// Browser end-to-end smoke (Stage 3.0g): the one test that runs public/app.js in a real browser. Headless Chrome over
// CDP (tests/helpers/browser.ts) against a stub server (PIAYN_STUB=1) with an empty home: the first project is made in
// the folder picker, a message gets the stub answer, a "!" command shows its card (Stage 3.1c), the language switches
// ko -> en in settings, a switch of Settings > Extensions goes off and on (Stage 3.1a), a memory proposal shows as the
// header pill and is approved in Settings > Memory (Stage 3.1b), the session menu
// closes on Esc and an overlay on the browser's Back, New session clicked before the project and session lists arrive
// waits for them (Stage 3.0l), the branch pill of a session in git opens the branch picker and a pick switches the
// folder (Stage 3.1e), and nothing reaches the console as an error. The steps share one
// page and run in order (each starts from where the previous left it). Then a second server serves a copy of public/
// with one fragment in each of app.d / lib.d / css.d (Stage 3.0h, PIAYN_PUBLIC_DIR): they load, and boot runs after the
// app.d fragment; the app.d one also registers a launcher entry, a session and a project header menu item (and a
// hidden one the keys skip) and a submit handler (Stage 3.0o hooks), which show and run; deleting the open session runs
// its sessionForget / sessionClose handlers and resets the page (Stage 3.0p), and its overlay (App.overlay, Stage 3.0s)
// is closed on the occasions it declared: a hash change, a dialog opening and the login form (after the launcher); its
// stream handlers (App.onSse, Stage 3.0r) run on the stream they were registered for:
// the list's feed at load and after the delete, the session's stream while the session is open. Skipped when there is
// no Chrome (CHROME_BIN).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";
import { missingFrom } from "./helpers/source.ts";
import { findChrome, launchBrowser, type Browser, type Page } from "./helpers/browser.ts";

cleanEnv();
const CHROME = findChrome();
const T = 20000;

// no Chrome: one skipped test that says so (and a line in the output), not a failure
if (!CHROME) {
  console.warn("tests/e2e.test.ts: skipped, no Chrome or Chromium found (set CHROME_BIN=/path/to/chrome to run it)");
  test.skip("browser e2e: no Chrome found (set CHROME_BIN)", () => {});
} else describe("browser e2e (headless Chrome)", () => {
  let srv: Srv | undefined, fragSrv: Srv | undefined, browser: Browser | undefined, page: Page, sid = "";
  // registered before tmpHome's own afterAll (hooks run in registration order): Chrome and the server stop first,
  // then their folders go
  afterAll(async () => {
    await browser?.close();
    await Promise.all([srv?.stop(), fragSrv?.stop()]);
  });
  const tmp = tmpHome("piayn-e2e-");
  const projDir = join(tmp, "e2e-proj");

  // public/ with a fragment in each directory (fragment rules: public/app.d/README.md). The app.d one wraps fetch at
  // load: boot's first request (/api/me) goes through it only when boot starts after the whole script has run.
  const fragPublic = join(tmp, "public");
  const fragments: Record<string, string> = {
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

  beforeAll(async () => {
    mkdirSync(projDir);
    cpSync(join(ROOT, "public"), fragPublic, { recursive: true });
    for (const [f, body] of Object.entries(fragments)) { mkdirSync(join(fragPublic, f.split("/")[0]!), { recursive: true }); writeFileSync(join(fragPublic, f), body); }
    // all settle before a failure is thrown, so afterAll stops whichever did start
    const [s, f, b] = await Promise.allSettled([
      startServer({ home: join(tmp, "home") }).then((x) => (srv = x)),
      startServer({ home: join(tmp, "frag-home"), env: { PIAYN_PUBLIC_DIR: fragPublic, PIAYN_SUBAGENT_GATHER_MS: "50" }, seedProject: true }).then((x) => (fragSrv = x)),
      // the browser's language is Korean: the app starts in ko (no stored choice in the fresh profile)
      launchBrowser(CHROME!, ["--lang=ko", "--accept-lang=ko"]).then((x) => (browser = x)),
    ]);
    for (const r of [s, f, b]) if (r.status === "rejected") throw r.reason;
    page = browser!.page;
  }, T);

  // The steps wait on what a person could see (the DOM, the URL, the history), not on app.js's variables, so a refactor
  // that renames or moves them does not break this test. Every open overlay is a history entry (public/lib.js
  // layerStack: history.state.piaynLayers is the depth of the current entry); the next step waits until the entries are
  // written, or a Back sent too early leaves the session.
  const layers = (n: number) => `((history.state && history.state.piaynLayers) || 0) === ${n}`;
  // the session the app shows: the active row in the list (its data-id)
  const shown = `(document.querySelector("#sessions .s-row.active") || {dataset: {}}).dataset.id`;
  // the folder the picker lists: its last breadcrumb (the title is the full path)
  const listed = `(document.querySelector('#pk-crumbs .pk-crumb[aria-current="location"]') || {}).title`;
  // a shared menu's entries as they show: data-act ("<act>:hidden" for a hidden one), "-" for a separator line
  const menuActs = (id: string) => `[...document.getElementById(${JSON.stringify(id)}).children].map((n) => n.classList.contains("menu-sep") ? "-" : n.dataset.act + (n.hidden ? ":hidden" : ""))`;
  // the Projects view, then the first project header's ⋯
  // the fragment's stream handlers (Stage 3.0r): each `sessions` event ran the both-streams one, then that stream's own;
  // "" when every entry is such a pair, else the entries
  const sseSeen = () => page.eval(`window.e2eFragment.sse.slice()`) as Promise<string[]>;
  const ssePairs = (sse: string[]) => sse.join(",").replace(/(^|,)(session),session-only|(^|,)(list),list-only/g, "").replace(/^,+/, "");
  const headMenu = async (p: Page) => {
    await p.eval(`document.querySelector('#side-view [data-side="projects"]').click()`);
    await p.until(`document.querySelector("#sessions .proj-more")`, "the Projects view");
    await p.eval(`document.querySelector("#sessions .proj-more").click()`);
    await p.until(`!document.getElementById("project-head-menu").hidden && ${layers(1)}`, "the project header menu");
  };

  test("loads in Korean with no project yet", async () => {
    await page.send("Page.navigate", { url: `${srv!.base}/` });
    await page.until(`document.readyState === "complete" && !document.getElementById("app").hidden && window.PiaynLib`, "the app");
    expect(await page.eval(`document.documentElement.lang`)).toBe("ko");
    expect(await page.eval(`document.querySelector("#new span").textContent`)).toBe("새 세션");
    expect(await page.eval(`document.getElementById("sessions").querySelectorAll(".s-row").length`)).toBe(0);
  }, T);

  test("new session with no project: the folder picker adds one and opens a session in it", async () => {
    await page.eval(`document.getElementById("new").click()`);
    await page.until(`!document.getElementById("picker").hidden && ${listed}`, "the folder picker");
    expect(await page.eval(`document.getElementById("pk-lead").hidden`)).toBe(false); // "add your first project"
    await page.eval(`document.getElementById("pk-type").click()`);
    await page.eval(`(() => { const i = document.getElementById("pk-path"); i.value = ${JSON.stringify(projDir)}; document.getElementById("pk-path-form").requestSubmit(); })()`);
    await page.until(`${listed} === ${JSON.stringify(realpathSync(projDir))}`, "the typed folder listed");
    await page.until(`!document.getElementById("pk-open").disabled`, "Open enabled");
    await page.eval(`document.getElementById("pk-open").click()`);
    await page.until(`/^#\\d+$/.test(location.hash) && ${shown} === location.hash.slice(1)`, "the new session open, its row active");
    await page.until(`document.getElementById("picker").hidden && ${layers(0)}`, "the picker closed");
    sid = await page.eval(`location.hash.slice(1)`);
    const projects = await (await fetch(`${srv!.base}/api/projects`)).json() as any;
    expect(projects.projects.map((p: any) => p.path)).toEqual([realpathSync(projDir)]);
  }, T);

  test("a message gets the stub answer", async () => {
    await page.eval(`document.getElementById("text").focus()`);
    await page.send("Input.insertText", { text: "hello e2e" });
    await page.until(`!document.getElementById("send").disabled`, "Send enabled");
    await page.eval(`document.getElementById("send").click()`);
    await page.until(`document.getElementById("col").textContent.includes("stub reply: hello e2e")`, "the stub answer");
    await page.until(`document.getElementById("stop").hidden`, "the turn over");
    expect(await page.eval(`document.getElementById("text").value`)).toBe("");
  }, T);

  test("!cmd (Stage 3.1c): runs in the session's folder, its card shows the output and exit code, the box empties", async () => {
    await page.eval(`(() => { const x = document.getElementById("text"); x.value = "!echo e2e-shell; exit 4"; x.dispatchEvent(new Event("input")); })()`);
    await page.until(`!document.getElementById("shell-hint").hidden`, "the composer's command hint");
    await page.eval(`document.getElementById("form").requestSubmit()`);
    await page.until(`(document.querySelector("#col details.shell .term") || {}).textContent === "e2e-shell\\n"`, "the command's card");
    expect(await page.eval(`[document.querySelector("#col details.shell").dataset.status, document.querySelector("#col details.shell .shell-bang").textContent, document.getElementById("text").value, document.getElementById("shell-hint").hidden]`))
      .toEqual(["error", "!", "", true]);
    expect(await page.eval(`document.querySelector("#col details.shell .badge").textContent`)).toBe(await page.eval(`PiaynI18n.t("shell.exit", { code: 4 })`));
    // ↑ brings the command back (after the session's own messages), and its hint with it (no input event)
    expect(await page.eval(`(() => {
      const x = document.getElementById("text"), hints = [];
      for (let i = 0; i < 5 && !x.value.startsWith("!"); i++) {
        for (const type of ["keydown", "keyup"]) x.dispatchEvent(new KeyboardEvent(type, { key: "ArrowUp", bubbles: true, cancelable: true }));
        hints.push(document.getElementById("shell-hint").hidden);
      }
      return [x.value, hints.slice(0, -1).every(Boolean), hints.at(-1)];
    })()`)).toEqual(["!echo e2e-shell; exit 4", true, false]);
    await page.eval(`(() => { const x = document.getElementById("text"); x.value = ""; x.dispatchEvent(new Event("input")); })()`);
    // a clipped card: Copy and "Show full output" are the card's own (no other #log handler: no notice, no page error)
    await page.eval(`(() => { const x = document.getElementById("text"); x.value = "!!seq 1 3000"; x.dispatchEvent(new Event("input")); document.getElementById("form").requestSubmit(); })()`);
    await page.until(`(() => { const c = [...document.querySelectorAll("#col details.shell")].at(-1); return c && c.querySelector(".shell-full") && c.querySelector(".term").textContent.endsWith("3000\\n"); })()`, "the clipped card");
    await page.eval(`[...document.querySelectorAll("#col details.shell")].at(-1).querySelector(".shell-copy").click()`);
    await page.until(`[...document.querySelectorAll("#col details.shell")].at(-1).querySelector(".shell-copy span").textContent !== PiaynI18n.t("code.copy")`, "Copy's answer");
    await page.eval(`[...document.querySelectorAll("#col details.shell")].at(-1).querySelector(".shell-full").click()`);
    await page.until(`(() => { const c = [...document.querySelectorAll("#col details.shell")].at(-1); return !c.querySelector(".shell-full") && c.querySelector(".term").textContent.startsWith("1\\n2\\n"); })()`, "the whole output");
    expect(await page.eval(`document.getElementById("notice").hidden`)).toBe(true);
    expect(page.errors).toEqual([]);
  }, T);

  test("session menu: Esc closes it, then the browser's Back closes it without leaving the session", async () => {
    const open = async () => {
      await page.eval(`document.querySelector('#sessions .s-row.active .s-more').click()`);
      await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the session menu");
    };
    await open();
    expect(await page.eval(`document.getElementById("session-menu").contains(document.activeElement)`)).toBe(true);
    // its entries (Stage 3.0o: built when it opens), in the old order; find shows for the open session, worktree not
    expect(missingFrom(await page.eval(menuActs("session-menu")), ["rename", "archive", "find", "export", "changes", "worktree:hidden", "-", "instructions", "plan", "goal", "schedules", "compact", "reset", "-", "delete"])).toEqual([]);
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("session-menu").hidden && ${layers(0)}`, "the menu closed by Esc");
    expect(await page.eval(`location.hash`)).toBe(`#${sid}`);
    expect(await page.eval(`document.activeElement && document.activeElement.classList.contains("s-more")`)).toBe(true); // focus back on ⋯
    await open();
    const nav = await page.send("Page.getNavigationHistory");
    await page.send("Page.navigateToHistoryEntry", { entryId: nav.entries[nav.currentIndex - 1].id });
    await page.until(`document.getElementById("session-menu").hidden && ${layers(0)}`, "the menu closed by Back");
    expect(await page.eval(`[location.hash, ${shown}]`)).toEqual([`#${sid}`, sid]);
  }, T);

  test("launcher: opens with the sessions and the actions in their order; Esc closes it", async () => {
    await page.eval(`document.getElementById("launch-btn").click()`);
    await page.until(`!document.getElementById("launcher").hidden && ${layers(1)}`, "the launcher");
    const rows = await page.eval(`[...document.querySelectorAll("#ln-list .ln-opt")].map((li) => [li.querySelector(".ln-label").textContent, li.querySelector(".ln-kind").textContent])`) as [string, string][];
    const t = (k: string) => page.eval(`PiaynI18n.t(${JSON.stringify(k)})`) as Promise<string>;
    expect(rows[0]![1]).toBe(await t("launcher.kindSession"));
    const want = await Promise.all(["session.new", "find.open", "changes.open", "menu.export", "menu.instructions", "project.add", "settings.appearance", "keys.title"].map(t));
    expect(missingFrom(rows.map((r) => r[0]), want)).toEqual([]);
    expect(rows.at(-1)![1]).toBe(await t("launcher.kindProject"));
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("launcher").hidden && ${layers(0)}`, "the launcher closed");
  }, T);

  test("project header menu: opens with its entries in their order; Esc closes it", async () => {
    await headMenu(page);
    expect(missingFrom(await page.eval(menuActs("project-head-menu")), ["model", "settings", "delete"])).toEqual([]);
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("project-head-menu").hidden && ${layers(0)}`, "the menu closed");
    await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
    await page.until(`${shown} === ${JSON.stringify(sid)}`, "the recent list again");
  }, T);

  test("branch picker (Stage 3.1e): the pill of a session in git opens it; a branch picked switches the folder, the pill and a note follow; Enter on the pill opens it, Esc closes it", async () => {
    if (!Bun.which("git")) return;
    const git = (...args: string[]) => {
      const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: projDir, env: { ...process.env, HOME: tmp, GIT_CONFIG_NOSYSTEM: "1" } });
      if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
      return r.stdout.toString().trim();
    };
    writeFileSync(join(projDir, "e2e.txt"), "x\n");
    git("init", "-q"); git("add", "-A"); git("commit", "-qm", "init"); git("branch", "dev");
    // a view change has the open stream read the folder's head again (at the latest HEAD_FRESH_MS after it)
    await page.eval(`document.getElementById("text").focus()`);
    await page.send("Input.insertText", { text: "branch e2e" });
    await page.eval(`document.getElementById("send").click()`);
    await page.until(`!document.getElementById("wt-pill").hidden && document.getElementById("wt-branch").textContent === "main"`, "the branch pill", 8000);
    await page.eval(`document.getElementById("wt-pill").click()`);
    await page.until(`!document.getElementById("branch-picker").hidden && ${layers(1)} && document.querySelectorAll("#bp-list .bp-opt").length === 2`, "the picker with main and dev");
    expect(await page.eval(`[...document.querySelectorAll("#bp-list .bp-opt")].map((li) => [li.querySelector(".bp-name").textContent, li.classList.contains("bp-current")])`)).toEqual([["main", true], ["dev", false]]);
    expect(await page.eval(`[document.activeElement.id, document.getElementById("bp-warn").textContent.length > 0]`)).toEqual(["bp-q", true]);
    await page.send("Input.insertText", { text: "dev" });
    await page.until(`document.querySelectorAll("#bp-list .bp-opt").length === 1`, "the list filtered");
    await page.key("Enter", "Enter", 13);
    await page.until(`document.getElementById("branch-picker").hidden && ${layers(0)} && document.getElementById("wt-branch").textContent === "dev"`, "switched: the picker closed, the pill says dev");
    expect(git("symbolic-ref", "--short", "HEAD")).toBe("dev");
    await page.until(`[...document.querySelectorAll("#col .note")].some((n) => n.textContent.includes("main") && n.textContent.includes("dev"))`, "the transcript note");
    await page.eval(`document.getElementById("wt-pill").focus()`);
    await page.key("Enter", "Enter", 13);
    await page.until(`!document.getElementById("branch-picker").hidden && ${layers(1)}`, "the picker opened from the keyboard");
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("branch-picker").hidden && ${layers(0)}`, "the picker closed by Esc");
    expect(await page.eval(`document.activeElement.id`)).toBe("wt-pill");
    // Stage 3.2c: "/branch" in the composer opens the picker, whose current row shows its upstream (here the local main:
    // even); "/branch main" switches back without it
    git("branch", "-q", "-u", "main");
    const submit = (v: string) => page.eval(`(() => { const x = document.getElementById("text"); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event("input")); document.getElementById("form").requestSubmit(); })()`);
    await page.until(`!busy && !sending`, "the session idle");
    await submit("/branch");
    await page.until(`!document.getElementById("branch-picker").hidden && ${layers(1)} && !!document.querySelector("#bp-list .bp-current .bp-track")`, "the picker from /branch with the upstream line");
    expect(await page.eval(`[document.querySelector("#bp-list .bp-current .bp-name").textContent, document.querySelector("#bp-list .bp-current .bp-track").textContent === PiaynI18n.t("branch.trackEven", { upstream: "main" }), document.getElementById("text").value]`)).toEqual(["dev", true, ""]);
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("branch-picker").hidden && ${layers(0)}`, "the picker closed again");
    await submit("/branch main");
    await page.until(`document.getElementById("wt-branch").textContent === "main" && document.getElementById("text").value === ""`, "/branch main switched back", 8000);
    expect(git("symbolic-ref", "--short", "HEAD")).toBe("main");
  }, T);

  test("settings: open, switch the language to English, close", async () => {
    await page.eval(`document.getElementById("settings-btn").click()`);
    await page.until(`!document.getElementById("settings").hidden && location.hash.startsWith("#settings/")`, "settings open");
    expect(await page.eval(`document.getElementById("st-title").textContent`)).toBe("설정");
    await page.eval(`document.getElementById("st-tab-general").click()`);
    await page.until(`location.hash === "#settings/general" && !document.getElementById("st-general").hidden`, "the General tab");
    await page.eval(`(() => { const s = document.getElementById("lang-select"); s.value = "en"; s.dispatchEvent(new Event("change")); })()`);
    await page.until(`document.documentElement.lang === "en"`, "the English UI");
    expect(await page.eval(`[document.getElementById("st-title").textContent, document.querySelector("#new span").textContent, document.querySelector("#st-tab-general span").textContent]`))
      .toEqual(["Settings", "New session", "General"]);
    expect(await page.eval(`localStorage.getItem("piayn-lang")`)).toBe("en");
    await page.eval(`document.getElementById("st-close").click()`);
    await page.until(`document.getElementById("settings").hidden && location.hash === "#${sid}"`, "settings closed");
    expect(await page.eval(shown)).toBe(sid);
  }, T);

  test("settings closes on the browser's Back too", async () => {
    await page.eval(`document.getElementById("settings-btn").click()`);
    await page.until(`!document.getElementById("settings").hidden && location.hash.startsWith("#settings/")`, "settings open");
    const nav = await page.send("Page.getNavigationHistory");
    await page.send("Page.navigateToHistoryEntry", { entryId: nav.entries[nav.currentIndex - 1].id });
    await page.until(`document.getElementById("settings").hidden && location.hash === "#${sid}"`, "settings closed by Back");
    expect(await page.eval(`[${shown}, document.getElementById("col").textContent.includes("stub reply: hello e2e")]`)).toEqual([sid, true]);
  }, T);

  // Stage 3.1a: Settings > Extensions lists the switches (GET /api/extensions); a click saves at once (POST), the
  // server has it, and a click back follows the default again
  test("settings > extensions: switch context files off and on again", async () => {
    const card = `document.querySelector('#se-list [data-ext="context-files"]')`;
    const checked = `${card}.querySelector('[aria-checked="true"]').dataset.extOpt`;
    const server = `fetch("/api/extensions").then((r) => r.json()).then((j) => j.extensions[0].on)`;
    await page.eval(`document.getElementById("settings-btn").click()`);
    await page.until(`!document.getElementById("settings").hidden`, "settings open");
    await page.eval(`document.getElementById("st-tab-extensions").click()`);
    await page.until(`location.hash === "#settings/extensions" && !document.getElementById("st-extensions").hidden && !!${card}`, "the Extensions tab with its card");
    expect(await page.eval(`[document.querySelector("#st-tab-extensions span").textContent, ${card}.querySelector("h3").textContent, ${checked}]`))
      .toEqual(["Extensions", "Project context files (AGENTS.md / CLAUDE.md)", "on"]);
    await page.eval(`${card}.querySelector('[data-ext-opt="off"]').click()`);
    await page.until(`${checked} === "off" && !${card}.querySelector("button").disabled && !document.getElementById("se-msg").hidden`, "switched off");
    expect(await page.eval(server)).toBe(false);
    await page.eval(`${card}.querySelector('[data-ext-opt="on"]').click()`);
    await page.until(`${checked} === "on" && !${card}.querySelector("button").disabled`, "switched on");
    expect(await page.eval(server)).toBe(true);
    // another tab switches it off (Stage 3.2e; its POST outside the page's own fetch): this card follows live (event:
    // extensions) with no request of the page's, and the last save's line goes
    await page.eval(`(() => { const f = window.fetch.bind(window); window.e2eExt = { n: 0, f, orig: window.fetch }; window.fetch = (u, i) => { if (String(u).includes("/api/extensions")) window.e2eExt.n++; return f(u, i); }; })()`);
    await page.eval(`window.e2eExt.f("/api/extensions", { method: "POST", headers: { "content-type": "application/json" }, body: '{"id":"context-files","on":false}' }).then((r) => r.ok)`);
    await page.until(`${checked} === "off" && document.getElementById("se-msg").hidden`, "the card follows the other tab's change");
    expect(await page.eval(`(() => { const n = window.e2eExt.n; window.e2eExt.n = 0; return n; })()`)).toBe(0);
    // the stream reconnects (EventSource's own open): an event sent while it was down is not replayed, so the tab loads
    // again, one GET of its own, and a card left stale (made stale here by hand) follows the server
    await page.eval(`(() => { extList = extList.map((r) => (r.id === "context-files" ? { ...r, on: true } : r)); renderExtensions(); })()`);
    expect(await page.eval(checked)).toBe("on");
    await page.eval(`events.dispatchEvent(new Event("open"))`);
    await page.until(`${checked} === "off"`, "the tab loads again when its stream opens");
    expect(await page.eval(`(() => { const n = window.e2eExt.n; window.fetch = window.e2eExt.orig; return n; })()`)).toBe(1);
    expect(await page.eval(server)).toBe(false);
    // a click on On is sent (also from a card left stale)
    await page.eval(`${card}.querySelector('[data-ext-opt="on"]').click()`);
    for (const end = Date.now() + 8000; !(await page.eval(server)) && Date.now() < end;) await Bun.sleep(15);
    expect(await page.eval(server)).toBe(true);
    await page.eval(`document.getElementById("st-close").click()`);
    await page.until(`document.getElementById("settings").hidden && location.hash === "#${sid}"`, "settings closed");
    // opened again: a fresh list, and the last save's line is gone
    await page.eval(`document.getElementById("settings-btn").click()`);
    await page.until(`!document.getElementById("settings").hidden`, "settings open again");
    await page.eval(`document.getElementById("st-tab-extensions").click()`);
    await page.until(`!document.getElementById("st-extensions").hidden && !!${card} && document.getElementById("se-msg").hidden`, "the Extensions tab without the old line");
    await page.eval(`document.getElementById("st-close").click()`);
    await page.until(`document.getElementById("settings").hidden && location.hash === "#${sid}"`, "settings closed again");
  }, T);

  // Stage 3.1d: the Files tile (public/app.d/files.js) from Alt+E: a folder opens in place, a file in the viewer; Esc
  // closes the viewer (the focus back on the file's row), then the tile; reopened: the open folder remembered, Go to file
  test("files tile: Alt+E opens it, a folder expands, a file opens in the viewer, Esc closes both; open folders remembered, Go to file", async () => {
    mkdirSync(join(projDir, "fdir"));
    writeFileSync(join(projDir, "fdir", "f.txt"), "files e2e\n");
    const row = (p: string) => `[...document.querySelectorAll("#ft-tree .ft-row")].find((b) => b.dataset.path === ${JSON.stringify(p)})`;
    await page.eval(`document.activeElement && document.activeElement.blur()`);
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "e", code: "KeyE", modifiers: 1, windowsVirtualKeyCode: 69 });
    await page.until(`document.getElementById("files") && !document.getElementById("files").hidden && ${row("fdir")} && ${layers(1)}`, "the Files tile");
    await page.eval(`${row("fdir")}.click()`);
    await page.until(`${row("fdir/f.txt")} && ${row("fdir")}.getAttribute("aria-expanded") === "true"`, "the folder open");
    await page.eval(`(() => { const b = ${row("fdir/f.txt")}; b.focus(); b.click(); })()`);
    await page.until(`!document.getElementById("viewer").hidden && document.getElementById("fv-body").textContent.includes("files e2e") && ${layers(2)}`, "the file in the viewer");
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("viewer").hidden && ${layers(1)}`, "the viewer closed");
    expect(await page.eval(`[document.activeElement.dataset.path, document.getElementById("files").hidden]`)).toEqual(["fdir/f.txt", false]);
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("files").hidden && ${layers(0)}`, "the tile closed");
    expect(await page.eval(`location.hash`)).toBe(`#${sid}`);
    // opened again: the folder opened before comes back open (piayn.files.open.<sid>); the panel sits inside #app, so
    // a modal that makes #app inert covers it too
    expect(await page.eval(`JSON.parse(localStorage.getItem("piayn.files.open.${sid}") || "[]")`)).toEqual(["fdir"]);
    await page.eval(`document.activeElement && document.activeElement.blur()`);
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "e", code: "KeyE", modifiers: 1, windowsVirtualKeyCode: 69 });
    await page.until(`!document.getElementById("files").hidden && ${row("fdir")} && ${row("fdir")}.getAttribute("aria-expanded") === "true" && ${row("fdir/f.txt")}`, "the remembered open folder");
    expect(await page.eval(`document.getElementById("files").parentElement.id`)).toBe("app");
    // Go to file: the filter hides the tree and ranks the @ list; Enter opens the first match in the viewer. (The server
    // keeps a session's file list for a moment, src/files.ts FileLists: wait until it has the new file.)
    for (const end = Date.now() + 8000; ;) {
      if (String(await page.eval(`fetch("/api/sessions/${sid}/files").then((r) => r.text())`)).includes("fdir/f.txt")) break;
      if (Date.now() > end) throw new Error("the file list never had fdir/f.txt");
      await Bun.sleep(50);
    }
    await page.eval(`(() => { const q = document.getElementById("ft-q"); q.focus(); q.value = "f.txt"; q.dispatchEvent(new Event("input")); })()`);
    await page.until(`document.getElementById("ft-tree").hidden && [...document.querySelectorAll("#ft-found .ft-hit")].some((b) => b.title === "fdir/f.txt")`, "the match");
    expect(await page.eval(`document.querySelector("#ft-found .ft-hit").title`)).toBe("fdir/f.txt");
    await page.key("Enter", "Enter", 13);
    await page.until(`!document.getElementById("viewer").hidden && document.getElementById("fv-body").textContent.includes("files e2e") && ${layers(2)}`, "the match in the viewer");
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("viewer").hidden && ${layers(1)} && document.activeElement && document.activeElement.id === "ft-q"`, "back in the filter");
    // the filter's first Esc empties it (the tree back), the next closes the tile
    await page.key("Escape", "Escape", 27);
    expect(await page.eval(`[document.getElementById("ft-q").value, document.getElementById("ft-tree").hidden, document.getElementById("ft-found").hidden, document.getElementById("files").hidden]`)).toEqual(["", false, true, false]);
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("files").hidden && ${layers(0)}`, "the tile closed again");
  }, T);

  // Stage 3.2d: the tile marks git changes (the project is a repository since the branch step: fdir/ is untracked); the
  // agent's write and a "!!" command end runs, after which the open tree is listed again in place (fdir stays open); the
  // deleted file's count opens the Changes view
  test("files tile marks: U on an untracked file, a dot on its folder; a run's new file and a deleted file show without Refresh", async () => {
    if (!Bun.which("git")) return;
    const row = (p: string) => `[...document.querySelectorAll("#ft-tree .ft-row")].find((b) => b.dataset.path === ${JSON.stringify(p)})`;
    const mark = (p: string) => `((${row(p)} || document.body).querySelector(".ft-st") || {}).textContent`;
    await page.eval(`document.activeElement && document.activeElement.blur()`);
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "e", code: "KeyE", modifiers: 1, windowsVirtualKeyCode: 69 });
    await page.until(`!document.getElementById("files").hidden && ${mark("fdir/f.txt")} === "U" && !!${row("fdir")}.querySelector(".ft-dot")`, "the marks");
    expect(await page.eval(`[${row("fdir/f.txt")}.querySelector(".ft-st").getAttribute("aria-label"), document.getElementById("ft-gone").hidden]`)).toEqual([await page.eval(`PiaynI18n.t("changes.status.new")`), true]);
    // the agent writes a file: when the run ends the open folder lists it, marked (no Refresh, fdir still open)
    await page.eval(`(() => { const x = document.getElementById("text"); x.value = ${JSON.stringify(`STUB_TOOL:write ${JSON.stringify({ path: "fdir/g.txt", content: "g\n" })}`)}; x.dispatchEvent(new Event("input")); document.getElementById("form").requestSubmit(); })()`);
    await page.until(`${mark("fdir/g.txt")} === "U" && ${row("fdir")}.getAttribute("aria-expanded") === "true" && !document.querySelector("#ft-tree .ft-note")`, "the written file in the tree", 10000);
    // a "!!" command deletes the committed file: its count shows, and opens the Changes view
    // (the stream's idle state can come before the server lets a command start: its /state says when)
    for (const end = Date.now() + 8000; ;) {
      if (await page.eval(`fetch("/api/sessions/${sid}/state").then((r) => r.json()).then((j) => !j.busy && !j.items.some((i) => i.queued) && !busy && !sending)`)) break;
      if (Date.now() > end) throw new Error("the session never went idle");
      await Bun.sleep(20);
    }
    await page.eval(`(() => { const x = document.getElementById("text"); x.value = "!!rm e2e.txt"; x.dispatchEvent(new Event("input")); document.getElementById("form").requestSubmit(); })()`);
    await page.until(`!document.getElementById("ft-gone").hidden && !${row("e2e.txt")}`, "the deleted count", 10000);
    expect(await page.eval(`document.getElementById("ft-gone").textContent`)).toBe(await page.eval(`PiaynI18n.t("files.deleted", { count: 1 })`));
    await page.eval(`document.getElementById("ft-gone").click()`);
    await page.until(`!document.getElementById("changes").hidden`, "the Changes view");
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("changes").hidden && !document.getElementById("files").hidden`, "Changes closed, the tile still open");
    await page.eval(`document.getElementById("ft-close").click()`);
    await page.until(`document.getElementById("files").hidden && ${layers(0)}`, "the tile closed");
    expect(page.errors).toEqual([]);
  }, T);

  // Stage 3.1b: the agent proposes a memory note (the stub calls remember); the header pill shows it waiting and opens
  // Settings > Memory on the session's project; Approve moves it to the approved notes and the pill goes
  test("memory: a proposal shows as the header pill; approved in Settings > Memory", async () => {
    const pending = `document.querySelector('#sme-list .sme-pending[data-note="1"]')`;
    await page.eval(`fetch("/api/sessions/${sid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ text: 'STUB_TOOL:remember {"text": "E2E note: run the tests with bun test."}' }))} }).then((r) => r.status)`);
    await page.until(`!document.getElementById("mem-chip").hidden`, "the memory pill");
    expect(await page.eval(`[document.querySelector("#mem-chip .mem-chip-text").textContent, document.getElementById("mem-chip").previousElementSibling.id]`)).toEqual(["1 to approve", "sched-chip"]);
    await page.eval(`document.getElementById("mem-chip").click()`);
    await page.until(`location.hash === "#settings/memory" && !document.getElementById("st-memory").hidden && !!${pending}`, "Settings > Memory with the proposal");
    expect(await page.eval(`${pending}.querySelector(".sme-text").textContent`)).toBe("E2E note: run the tests with bun test.");
    await page.eval(`${pending}.querySelector('[data-mem-act="approve"]').click()`);
    await page.until(`!!document.querySelector('#sme-list .sme-approved[data-note="1"]') && !document.getElementById("sme-msg").hidden && document.getElementById("mem-chip").hidden`, "approved, the pill gone");
    expect(await page.eval(`fetch("/api/memory").then((r) => r.json()).then((j) => j.projects[0])`)).toMatchObject({ pending: 0, approved: 1 });
    await page.eval(`document.getElementById("st-close").click()`);
    await page.until(`document.getElementById("settings").hidden && location.hash === "#${sid}"`, "settings closed");
  }, T);

  // Stage 3.0l: "New session" right after the app shows, before /api/projects and /api/sessions have answered, once
  // opened the first-project picker (no projects known yet). A script that runs before the page's own holds both
  // requests until the test releases them (no timing guess). After the wait showApp's refreshSessions has already
  // auto-opened the most recent session (it awaits both requests first), so the new one goes into that session's
  // project, as a click after the load does. A second project, newer than the first (its lastUsed), is the target by
  // the projects alone: a wait for the projects only would pick it. Nothing shows while the lists load, so a second
  // click meanwhile is dropped (one session, not one per click).
  test("new session before the project and session lists arrive: waits for them (no picker, the open session's project, one session)", async () => {
    const projDir2 = join(tmp, "e2e-proj2");
    mkdirSync(projDir2);
    const p1 = (await (await fetch(`${srv!.base}/api/projects`)).json() as any).projects[0].id;
    const p2 = (await page.eval(`fetch("/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ path: projDir2 }))} }).then((r) => r.json())`)).id;
    const sessionsNow = async () => (await (await fetch(`${srv!.base}/api/sessions`)).json() as any).sessions as any[];
    const before = (await sessionsNow()).length;
    // the precondition that makes the session-list wait matter: by the projects alone the target is the second project
    expect(await page.eval(`fetch("/api/projects").then((r) => r.json()).then((p) => PiaynLib.newSessionTarget(null, p.projects, []))`)).toBe(p2);
    const hold = `(() => {
      const real = window.fetch, held = [], hashes = [];
      window.e2eHold = { held, hashes, posts: 0, off: false, release() { this.off = true; for (const go of held.splice(0)) go(); } };
      window.fetch = (url, init) => {
        const u = String(url);
        if (u === "/api/sessions" && init && init.method === "POST") window.e2eHold.posts++;
        if (window.e2eHold.off || (u !== "/api/projects" && u !== "/api/sessions")) return real(url, init);
        return new Promise((go) => held.push(() => go(real(url, init))));
      };
      for (const k of ["pushState", "replaceState"]) {
        const f = history[k].bind(history);
        history[k] = (st, title, url) => { if (url !== undefined) hashes.push(String(url)); return f(st, title, url); };
      }
    })();`;
    const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: hold });
    try {
      await page.send("Page.navigate", { url: `${srv!.base}/` });
      await page.until(`document.readyState === "complete" && !document.getElementById("app").hidden && window.e2eHold && e2eHold.held.length === 2`, "the app with both lists held");
      // the click must not open the picker (it did at once, before any await); the second one is dropped
      expect(await page.eval(`(() => { document.getElementById("new").click(); document.getElementById("new-top").click(); return document.getElementById("picker").hidden; })()`)).toBe(true);
      expect(await page.eval(`[location.hash, e2eHold.posts]`)).toEqual(["", 0]); // nothing created yet: it waits for the lists
      await page.eval(`e2eHold.release()`);
      await page.until(`/^#\\d+$/.test(location.hash) && location.hash.slice(1) !== ${JSON.stringify(sid)} && ${shown} === location.hash.slice(1)`, "a new session open, its row active");
      expect(await page.eval(`[document.getElementById("picker").hidden, ${layers(0)}, e2eHold.posts]`)).toEqual([true, true, 1]);
      const opened = await page.eval(`location.hash.slice(1)`);
      // the most recent session opened first (refreshSessions), then the new one
      expect(await page.eval(`e2eHold.hashes`)).toEqual([`#${sid}`, `#${opened}`]);
      const rows = await sessionsNow();
      expect(rows.length).toBe(before + 1);
      expect(rows.find((s: any) => s.id === opened)?.projectId).toBe(p1);
    } finally {
      await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    }
  }, T);

  test("fragments (app.d, lib.d, css.d) load, and boot runs after the app.d one", async () => {
    await page.send("Page.navigate", { url: `${fragSrv!.base}/` });
    await page.until(`document.readyState === "complete" && !document.getElementById("app").hidden && window.e2eFragment`, "the app with the fragments");
    const got = await page.eval(`(() => { const f = window.e2eFragment; return { first: f.fetches[0], lib: f.lib, app: f.app, css: getComputedStyle(document.documentElement).getPropertyValue("--e2e-fragment").trim() }; })()`);
    expect(got).toEqual({ first: "/api/me", lib: "lib.d", app: "function", css: '"css.d"' });
    expect(await page.eval(`document.querySelector("#new span").textContent`)).toBe("새 세션"); // the app itself still boots (its own origin: ko)
    // no session yet: the list's own feed is open, its first `sessions` event ran the fragment's handlers for it
    await page.until(`window.e2eFragment.sse.length >= 2`, "the list feed's first event");
    expect((await sseSeen()).slice(0, 2)).toEqual(["list", "list-only"]);
  }, T);

  test("fragment entries (Stage 3.0o): the launcher entry, the session and project header menu items show in place and run; the submit handler takes its text, others still go", async () => {
    const ran = () => page.eval(`window.e2eFragment.ran.slice()`) as Promise<string[]>;
    // a session in the seeded project (the only one: New session opens it there)
    await page.until(`!document.getElementById("new").disabled`, "New session ready");
    await page.eval(`document.getElementById("new").click()`);
    await page.until(`/^#\\d+$/.test(location.hash) && ${shown} === location.hash.slice(1)`, "a session open");
    const fsid = await page.eval(`location.hash.slice(1)`) as string;
    // the session stream's first `sessions` event: the fragment's handlers for it ran (none of the list's)
    await page.until(`window.e2eFragment.sse.includes("session")`, "the session stream's first event");
    expect(ssePairs(await sseSeen())).toBe("");
    // the session menu: between reset and delete (order 145)
    await page.eval(`document.querySelector('#sessions .s-row.active .s-more').click()`);
    await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the session menu");
    expect(missingFrom(await page.eval(menuActs("session-menu")), ["reset", "-", "e2e", "delete"])).toEqual([]);
    expect(await page.eval(`document.querySelector('#session-menu [data-act="e2e"]').textContent`)).toBe("e2e menu item");
    await page.eval(`document.querySelector('#session-menu [data-act="e2e"]').click()`);
    await page.until(`document.getElementById("session-menu").hidden && ${layers(0)}`, "the menu closed by its item");
    expect(await ran()).toEqual([`menu:${fsid}`]);
    // the launcher: after the shortcuts list, before the projects (order 115)
    await page.eval(`document.getElementById("launch-btn").click()`);
    await page.until(`!document.getElementById("launcher").hidden && ${layers(1)}`, "the launcher");
    const labels = await page.eval(`[...document.querySelectorAll("#ln-list .ln-label")].map((n) => n.textContent)`) as string[];
    expect(missingFrom(labels, [await page.eval(`PiaynI18n.t("keys.title")`), "e2e launcher entry"])).toEqual([]);
    await page.eval(`[...document.querySelectorAll("#ln-list .ln-opt")].find((li) => li.textContent.includes("e2e launcher entry")).click()`);
    await page.until(`document.getElementById("launcher").hidden && ${layers(0)}`, "the launcher closed by its row");
    expect(await ran()).toEqual([`menu:${fsid}`, "launcher"]);
    // the project header menu: between settings and delete (order 25); a hidden item (order 5, first) is in the menu but
    // neither opening it nor the arrow keys focus it
    await headMenu(page);
    expect(missingFrom(await page.eval(menuActs("project-head-menu")), ["e2e-hidden:hidden", "model", "settings", "e2e", "delete"])).toEqual([]);
    const focused = () => page.eval(`document.activeElement.dataset.act`);
    expect(await focused()).toBe("model");
    await page.key("ArrowUp", "ArrowUp", 38);
    expect(await focused()).toBe("delete");
    await page.key("ArrowDown", "ArrowDown", 40);
    expect(await focused()).toBe("model");
    await page.eval(`document.querySelector('#project-head-menu [data-act="e2e"]').click()`);
    await page.until(`document.getElementById("project-head-menu").hidden && ${layers(0)}`, "the head menu closed by its item");
    expect((await ran()).at(-1)).toBe(`head:${TEST_PROJECT}`);
    await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
    await page.until(`${shown} === ${JSON.stringify(fsid)}`, "the recent list again");
    // submit: "!..." is the fragment's (nothing is sent, the text stays); anything else is still a message
    const submit = (v: string) => page.eval(`(() => { const x = document.getElementById("text"); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event("input")); document.getElementById("form").requestSubmit(); })()`);
    await submit("!e2e");
    await page.until(`window.e2eFragment.ran.includes("submit:!e2e")`, "the submit handler");
    expect([await page.eval(`document.getElementById("text").value`), await page.eval(`window.e2eFragment.fetches.some((u) => u.includes("/messages"))`)]).toEqual(["!e2e", false]);
    await submit("hello fragment");
    await page.until(`document.getElementById("col").textContent.includes("stub reply: hello fragment")`, "the stub answer");
    expect(await ran()).toEqual([`menu:${fsid}`, "launcher", `head:${TEST_PROJECT}`, "submit:!e2e"]);
  }, T);

  test("session end, overlays and login (Stage 3.0p, 3.0s): deleting the open session forgets it and closes it (the fragment's handlers run); the fragment's overlay closes on a hash change, a dialog and the login form", async () => {
    const ran = () => page.eval(`window.e2eFragment.ran.slice()`) as Promise<string[]>;
    const fsid = await page.eval(`location.hash.slice(1)`) as string;
    expect(fsid).toMatch(/^\d+$/);
    expect(await page.eval(`document.getElementById("col").children.length > 0`)).toBe(true); // the previous step's message
    await page.eval(`document.querySelector('#sessions .s-row.active .s-more').click()`);
    await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the session menu");
    await page.eval(`document.querySelector('#session-menu [data-act="delete"]').click()`);
    await page.until(`!document.getElementById("confirm").hidden`, "the delete confirmation");
    await page.eval(`document.getElementById("cf-ok").click()`);
    const empty = await page.eval(`PiaynI18n.t("session.new")`);
    await page.until(`location.hash === "" && document.getElementById("title").textContent === ${JSON.stringify(empty)} && !document.getElementById("col").children.length`, "no session shown");
    expect(await page.eval(`[document.getElementById("meter").hidden, document.querySelector("#sessions .s-row.active"), document.documentElement.dataset.view]`)).toEqual([true, null, "empty"]);
    // (forgotten twice when the stream's `gone` beats the delete's answer: it closes the session, the answer's call only
    // forgets it again)
    const ends = (await ran()).filter((r) => r.startsWith("forget:") || r.startsWith("close:"));
    expect(ends.slice(0, 2)).toEqual([`forget:${fsid}`, `close:${fsid}:null`]);
    expect(ends.slice(2).every((r) => r === `forget:${fsid}`)).toBe(true);
    // no session open again: the list's feed came back, and its first event ran the list's handlers
    await page.until(`window.e2eFragment.sse.lastIndexOf("list") > window.e2eFragment.sse.lastIndexOf("session")`, "the list feed again");
    expect(ssePairs(await sseSeen())).toBe("");
    // the fragment's overlay (Stage 3.0s): a hash change closes it (an edited URL: settings by its route), and so does a
    // dialog opening ("open:overlay": the shortcuts list); the launcher opening does not (not one of its occasions)
    const closed = () => page.eval(`window.e2eFragment.closed.slice()`) as Promise<string[]>;
    let seen = (await closed()).length;
    await page.eval(`location.hash = "#settings/general"`);
    await page.until(`!document.getElementById("settings").hidden && window.e2eFragment.closed.length > ${seen}`, "settings by its route");
    expect((await closed()).slice(seen)).toEqual(["#settings/general:true"]);
    await page.eval(`document.getElementById("st-close").click()`);
    await page.until(`document.getElementById("settings").hidden && location.hash === ""`, "settings closed");
    seen = (await closed()).length;
    await page.eval(`document.getElementById("launch-btn").click()`);
    await page.until(`!document.getElementById("launcher").hidden`, "the launcher");
    await page.eval(`[...document.querySelectorAll("#ln-list .ln-opt")].find((li) => li.textContent.includes(PiaynI18n.t("keys.title"))).click()`);
    await page.until(`!document.getElementById("keys").hidden && document.getElementById("launcher").hidden`, "the shortcuts list");
    expect((await closed()).slice(seen)).toEqual([":true"]);
    await page.eval(`document.getElementById("keys-close").click()`);
    await page.until(`document.getElementById("keys").hidden && ${layers(0)}`, "the shortcuts list closed");
    // the login form (every 401 lands in showLogin): the open launcher is closed before the fragment's overlay is
    seen = (await closed()).length;
    await page.eval(`document.getElementById("launch-btn").click()`);
    await page.until(`!document.getElementById("launcher").hidden`, "the launcher");
    await page.eval(`showLogin()`);
    await page.until(`!document.getElementById("login").hidden && document.getElementById("app").hidden`, "the login form");
    expect([(await closed()).slice(seen), await page.eval(`document.getElementById("launcher").hidden`)]).toEqual([[":true"], true]);
  }, T);

  // Stage 3.2b: slash commands run through the App.command registry: every COMMANDS entry has a runner at run time, a
  // built-in one (/stop with nothing running: its reason as an info notice, the text kept) and the fragment's own (its
  // argument and the open session; done: the box empties) run from the composer
  test("slash command runners (Stage 3.2b): a built-in and a fragment's command run from the composer", async () => {
    await page.send("Page.navigate", { url: `${fragSrv!.base}/` });
    await page.until(`document.readyState === "complete" && !document.getElementById("app").hidden && window.e2eFragment && !document.getElementById("new").disabled`, "the app with the fragments again");
    expect(await page.eval(`(() => { const a = App.commandNames().slice().sort(), b = PiaynLib.COMMANDS.map((c) => c.name).sort(); return [JSON.stringify(a) === JSON.stringify(b), a.includes("e2e-cmd"), a.includes("stop")]; })()`)).toEqual([true, true, true]);
    await page.eval(`document.getElementById("new").click()`);
    await page.until(`/^#\\d+$/.test(location.hash) && ${shown} === location.hash.slice(1)`, "a session open");
    const csid = await page.eval(`location.hash.slice(1)`) as string;
    const submit = (v: string) => page.eval(`(() => { const x = document.getElementById("text"); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event("input")); document.getElementById("form").requestSubmit(); })()`);
    await submit("/stop");
    const why = await page.eval(`PiaynI18n.t("cmd.notWorking")`);
    await page.until(`!document.getElementById("notice").hidden && document.getElementById("notice").textContent === ${JSON.stringify(why)}`, "/stop's reason");
    expect([await page.eval(`document.getElementById("text").value`), await page.eval(`document.getElementById("notice").classList.contains("info")`)]).toEqual(["/stop", true]);
    await submit("/e2e-cmd hello");
    await page.until(`window.e2eFragment.ran.includes(${JSON.stringify(`cmd:hello:${csid}`)})`, "the fragment's command");
    await page.until(`document.getElementById("text").value === ""`, "the box emptied");
    expect(await page.eval(`window.e2eFragment.fetches.some((u) => u.includes("/messages"))`)).toBe(false);
  }, T);

  // Stage 3.2g: Settings > Webhooks (public/app.d/webhooks.js): the switch on, a generic hook made for the open session in
  // the form; its address shows once (Copy clicked) and a post to it becomes the session's message; Rotate (confirmed)
  // shows a new address and the old one is dead; Done, then Delete (confirmed) empties the list; the session picker's
  // project groups; a GitHub hook's secret Copy button. Posts go from the test process (a 404 from the page would be a
  // console error).
  test("webhooks (Stage 3.2g): made in Settings > Webhooks, a post arrives, rotate and delete", async () => {
    const wsid = await page.eval(`location.hash.slice(1)`) as string;
    expect(await page.eval(`fetch("/api/extensions", { method: "POST", headers: { "content-type": "application/json" }, body: '{"id":"webhooks","on":true}' }).then((r) => r.status)`)).toBe(200);
    await page.eval(`document.getElementById("settings-btn").click()`);
    await page.until(`!document.getElementById("settings").hidden`, "settings open");
    await page.eval(`document.getElementById("st-tab-webhooks").click()`);
    await page.until(`location.hash === "#settings/webhooks" && !document.getElementById("st-webhooks").hidden && document.getElementById("swh-session").value === ${JSON.stringify(wsid)} && !!document.querySelector("#swh-list .swh-empty")`, "the Webhooks tab, the open session chosen");
    expect(await page.eval(`document.getElementById("swh-off").hidden`)).toBe(true);
    await page.eval(`(() => { document.getElementById("swh-name").value = "e2e hook"; document.getElementById("swh-kind").value = "generic"; document.getElementById("swh-instr").value = "E2E webhook instructions"; document.getElementById("swh-add-ok").click(); })()`);
    const url = `document.getElementById("swh-copy-copy-url")`;
    await page.until(`!document.getElementById("swh-made").hidden && !!${url} && !!document.querySelector("#swh-list .swh-hook")`, "the new address, once");
    const first = await page.eval(`${url}.value`) as string;
    expect(first.startsWith(`${fragSrv!.base}/hook/`)).toBe(true);
    expect(await page.eval(`document.querySelector("#swh-list .swh-addr").textContent.endsWith("/…")`)).toBe(true); // the list never shows the secret
    await page.eval(`document.querySelector('#swh-made [data-wh-act="copy-url"]').click()`);
    await page.until(`!document.getElementById("swh-msg").hidden`, "copy answered");
    const post = async (u: string) => (await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ e2e: "webhook payload arrived" }) })).status;
    expect(await post(first)).toBe(202);
    for (let end = Date.now() + 8000; Date.now() < end;) {
      const st = await (await fetch(`${fragSrv!.base}/api/sessions/${wsid}/state`)).json() as any;
      if (JSON.stringify(st.items ?? []).includes("[via webhook e2e hook]")) break;
      await Bun.sleep(20);
    }
    expect(JSON.stringify((await (await fetch(`${fragSrv!.base}/api/sessions/${wsid}/state`)).json() as any).items)).toContain("webhook payload arrived");
    // rotate: asks first; a new address, the old one dead
    await page.eval(`document.querySelector('#swh-list .swh-hook [data-wh-act="rotate"]').click()`);
    await page.until(`!document.getElementById("confirm").hidden`, "the rotate question");
    await page.eval(`document.getElementById("cf-ok").click()`);
    await page.until(`!!${url} && ${url}.value !== ${JSON.stringify(first)} && !document.querySelector("#swh-list button").disabled`, "a new address");
    expect([await post(first), await post(await page.eval(`${url}.value`) as string)]).toEqual([404, 202]);
    await page.eval(`document.querySelector('#swh-made [data-wh-act="done"]').click()`);
    await page.until(`document.getElementById("swh-made").hidden`, "the address card gone");
    await page.eval(`document.querySelector('#swh-list .swh-hook [data-wh-act="delete"]').click()`);
    await page.until(`!document.getElementById("confirm").hidden`, "the delete question");
    await page.eval(`document.getElementById("cf-ok").click()`);
    await page.until(`!!document.querySelector("#swh-list .swh-empty") && !document.getElementById("swh-msg").hidden`, "the list empty again");
    expect(await page.eval(`fetch("/api/webhooks").then((r) => r.json()).then((j) => j.hooks.length)`)).toBe(0);
    // the picker: the open session under its project's group, named as the cards name it (never the raw "(untitled)")
    expect(await page.eval(`(() => { const o = document.querySelector("#swh-session option[value=" + JSON.stringify(${JSON.stringify(wsid)}) + "]"); return [o.parentElement.tagName, o.textContent.includes("(untitled)"), !!o.textContent]; })()`)).toEqual(["OPTGROUP", false, true]);
    // a GitHub hook: its made card has the secret with its own Copy button (clicked: copied or "could not copy", no error)
    await page.eval(`(() => { document.getElementById("swh-name").value = "e2e github"; document.getElementById("swh-kind").value = "github"; document.getElementById("swh-add-ok").click(); })()`);
    await page.until(`!document.getElementById("swh-made").hidden && !!document.querySelector('#swh-made [data-wh-act="copy-secret"]')`, "the GitHub hook's secret, once");
    await page.eval(`document.querySelector('#swh-made [data-wh-act="copy-secret"]').click()`);
    await page.until(`[t("hook.copied"), t("hook.copyFailed")].includes(document.getElementById("swh-msg").textContent)`, "secret copy answered");
    await page.eval(`document.querySelector('#swh-made [data-wh-act="done"]').click()`);
    await page.until(`document.getElementById("swh-made").hidden`, "the secret card gone");
    expect(await page.eval(`fetch("/api/webhooks").then((r) => r.json()).then((j) => Promise.all(j.hooks.map((h) => fetch("/api/webhooks/" + h.id, { method: "DELETE", headers: { "content-type": "application/json" } }).then((r) => r.status))))`)).toEqual([200]);
    await page.eval(`document.getElementById("st-close").click()`);
    await page.until(`document.getElementById("settings").hidden && location.hash === ${JSON.stringify(`#${wsid}`)}`, "settings closed");
  }, T);

  // Stage 3.2f: under the agent's remember call: a proposal waits with Approve / Edit / Reject on its (opened) card;
  // Approve there approves it (the card and its badge say so); a proposed removal rejected there keeps the note; a
  // decision from another client (a request, not this page) reaches the card through the state; a reload shows the same
  test("memory under the call (Stage 3.2f): approve and reject right under the agent's remember call; other clients and a reload agree", async () => {
    const msid = await page.eval(`location.hash.slice(1)`) as string;
    const pid = await page.eval(`currentProjectId()`) as string;
    const say = (args: unknown) => page.eval(`fetch("/api/sessions/${msid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ text: `STUB_TOOL:remember ${JSON.stringify(args)}` }))} }).then((r) => r.status)`);
    const card = (n: number) => `[...document.querySelectorAll("#log details.tool[data-mem-call]")][${n}]`;
    const state = (n: number) => `(${card(n)} && ${card(n)}.querySelector(".mem-call") && ${card(n)}.querySelector(".mem-call").dataset.state)`;
    const badge = (n: number) => `${card(n)}.querySelector("summary .mem-call-badge").textContent`;
    const tr = (key: string) => page.eval(`PiaynI18n.t(${JSON.stringify(key)})`) as Promise<string>;
    const notes = () => page.eval(`fetch("/api/memory/${pid}").then((r) => r.json()).then((j) => j.notes)`) as Promise<any[]>;
    expect(await say({ text: "E2E call note: build with bun run build." })).toBe(202);
    await page.until(`${state(0)} === "waiting" && ${card(0)}.open`, "the proposal waits under the call (the card open)");
    expect(await page.eval(`[...${card(0)}.querySelectorAll(".mem-call [data-mem-call-act]")].map((b) => b.dataset.memCallAct)`)).toEqual(["approve", "edit", "reject"]);
    expect(await page.eval(`${card(0)}.querySelector(".mem-call .mem-call-text").textContent`)).toBe("E2E call note: build with bun run build.");
    expect(await page.eval(badge(0))).toBe(await tr("mem.call.badge.waiting"));
    await page.eval(`${card(0)}.querySelector('.mem-call [data-mem-call-act="approve"]').click()`);
    await page.until(`${state(0)} === "approved"`, "approved under the call");
    expect([await page.eval(badge(0)), await page.eval(`${card(0)}.querySelector(".mem-call-outcome").textContent`)]).toEqual([await tr("mem.call.badge.approved"), await tr("mem.call.approved")]);
    const id = (await notes()).find((n) => n.text === "E2E call note: build with bun run build.").id;
    expect((await notes()).find((n) => n.id === id).status).toBe("approved");
    // a proposed removal of that note: Reject under the call keeps it
    expect(await say({ action: "remove", id })).toBe(202);
    await page.until(`${state(1)} === "waiting"`, "the removal waits");
    expect(await page.eval(`[...${card(1)}.querySelectorAll(".mem-call [data-mem-call-act]")].map((b) => b.dataset.memCallAct)`)).toEqual(["approve", "reject"]);
    await page.eval(`${card(1)}.querySelector('.mem-call [data-mem-call-act="reject"]').click()`);
    await page.until(`${state(1)} === "kept"`, "rejected: the note stays");
    expect([(await notes()).find((n) => n.id === id)?.proposal, await page.eval(badge(1))]).toEqual([undefined, await tr("mem.call.badge.kept")]);
    // new text for it, approved by another client: the card follows (the state's memory rev)
    expect(await say({ action: "update", id, text: "E2E call note: build with make." })).toBe(202);
    await page.until(`${state(2)} === "waiting" && !!${card(2)}.querySelector(".mem-call del.mem-call-old")`, "the update waits (old text struck through)");
    const r = await page.eval(`fetch("/api/memory/${pid}/${id}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "approve", expect: { text: "E2E call note: build with make." } }) }).then((r) => r.status)`);
    expect(r).toBe(200);
    await page.until(`${state(2)} === "applied"`, "applied, from another client's decision");
    // a reload shows the same
    await page.send("Page.navigate", { url: `${fragSrv!.base}/#${msid}` });
    await page.until(`document.readyState === "complete" && ${state(0)} === "approved" && ${state(1)} === "kept" && ${state(2)} === "applied"`, "the same after a reload");
    expect(await page.eval(`document.querySelectorAll("#log .mem-call button").length`)).toBe(0);
    // the notes cannot be fetched (offline, a restart): one request, no loop from the cards' own render; the next
    // change (here an explicit load) fetches them again and the cards come back
    await page.eval(`(() => { window.__memGets = 0; window.__fetch = window.fetch; window.fetch = (u, o) => (String(u).startsWith("/api/memory/") ? (window.__memGets++, Promise.reject(new TypeError("offline"))) : window.__fetch(u, o)); })()`);
    await page.eval(`(() => { memCalls.notes = null; memCallsRender(); })()`);
    await page.until(`window.__memGets >= 1 && !memCalls.loading`, "the failed load");
    await page.eval(`new Promise((r) => setTimeout(r, 100))`);
    expect(await page.eval(`window.__memGets`)).toBe(1);
    await page.eval(`(() => { window.fetch = window.__fetch; memCallsLoad(memCalls.pid); })()`);
    await page.until(`${state(0)} === "approved" && ${state(2)} === "applied"`, "the cards back after the next load");
  }, T);

  // Stage 3.2h: the agent spawns a subagent (the stub calls the subagent tool): its card shows in the transcript with
  // its status and Open, its report comes back folded; the header pill opens the list (Esc closes it, the focus back on
  // the pill); a row opens the child's session (its header: its name), whose parent line has its session menu (⋯) and
  // leads back; the card's ⋯ deletes the child (its card says so, the pill goes)
  test("subagents (Stage 3.2h): the spawn card and the report; the pill opens the list, Esc closes it; a row and the parent line move between the sessions; the card's menu deletes the child", async () => {
    const psid = await page.eval(`location.hash.slice(1)`) as string;
    const body = JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-helper", message: "hello sub" })}` });
    expect(await page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
    await page.until(`document.querySelector('#col .sa-card[data-status="idle"]') && document.querySelector("#col details.sa-report")`, "the spawn card and the report");
    const child = await page.eval(`document.querySelector("#col .sa-card").dataset.sid`) as string;
    expect(await page.eval(`[document.querySelector("#col .sa-card .sa-label").textContent, document.querySelector("#col .sa-card .sa-open").getAttribute("href")]`)).toEqual([await page.eval(`PiaynI18n.t("sa.card", { name: "e2e-helper" })`), `#${child}`]);
    await page.eval(`document.querySelector("#col details.sa-report summary").click()`);
    await page.until(`document.querySelector("#col details.sa-report").open && document.querySelector("#col .sa-report-text").textContent.includes("stub reply: hello sub")`, "the report unfolded");
    await page.until(`!document.getElementById("sa-chip").hidden`, "the subagents pill");
    await page.eval(`(() => { const b = document.getElementById("sa-chip"); b.focus(); b.click(); })()`);
    await page.until(`!document.getElementById("sa-list").hidden && ${layers(1)} && document.activeElement && document.activeElement.classList.contains("sa-row-link")`, "the list, its row focused");
    expect(await page.eval(`document.querySelectorAll("#sa-rows .sa-row").length`)).toBe(1);
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("sa-list").hidden && ${layers(0)} && document.activeElement === document.getElementById("sa-chip")`, "the list closed, the focus on the pill");
    await page.eval(`document.getElementById("sa-chip").click()`);
    await page.until(`!document.getElementById("sa-list").hidden`, "the list again");
    await page.eval(`document.querySelector("#sa-rows .sa-row-link").click()`);
    await page.until(`location.hash === "#${child}" && document.getElementById("sa-list").hidden && !document.getElementById("sa-parent").hidden && document.getElementById("col").textContent.includes("stub reply: hello sub")`, "the child's session, its parent line");
    expect(await page.eval(`document.querySelector("#sa-parent .sa-parent-link").getAttribute("href")`)).toBe(`#${psid}`);
    await page.until(`document.getElementById("title").textContent === "e2e-helper"`, "the child's name in the header (not its first message)");
    // the parent line's ⋯: the open child's session menu (Esc closes it, the focus back on the ⋯)
    await page.eval(`document.querySelector("#sa-parent .sa-parent-more").click()`);
    await page.until(`!document.getElementById("session-menu").hidden && document.querySelector('#session-menu [data-act="delete"]') && document.querySelector("#sa-parent .sa-parent-more").getAttribute("aria-expanded") === "true"`, "the child's session menu");
    await page.key("Escape", "Escape", 27);
    await page.until(`document.getElementById("session-menu").hidden && document.activeElement === document.querySelector("#sa-parent .sa-parent-more")`, "the menu closed");
    await page.eval(`document.querySelector("#sa-parent .sa-parent-link").click()`);
    await page.until(`location.hash === "#${psid}" && document.getElementById("sa-parent").hidden && document.querySelector("#col .sa-card")`, "back in the parent");
    // the card's ⋯ → Delete → confirm: the child goes, its card says deleted (no Open, no ⋯), the pill goes
    await page.eval(`document.querySelector("#col .sa-card .sa-more").click()`);
    await page.until(`!document.getElementById("session-menu").hidden`, "the card's session menu");
    await page.eval(`document.querySelector('#session-menu [data-act="delete"]').click()`);
    await page.until(`!document.getElementById("confirm").hidden`, "the delete confirmation");
    await page.eval(`document.getElementById("cf-ok").click()`);
    await page.until(`document.querySelector('#col .sa-card[data-status="deleted"]') && !document.querySelector("#col .sa-card .sa-open") && !document.querySelector("#col .sa-card .sa-more") && document.getElementById("sa-chip").hidden && location.hash === "#${psid}"`, "the child deleted");
    expect(page.errors).toEqual([]);
  }, T);

  test("no console errors", () => {
    expect(page.errors).toEqual([]);
  });
});
