// Stage 10.3e (design .wt/notes/10.3/design/01-choice-ui.md §2–3, §5; 04 §3): the "New worktree session" sheet. The
// module makes a git repository with a local bare remote (origin: a path, no network) whose origin/main is a commit
// ahead of the checkout, and a project whose new sessions ask each time (Stage 12.4m, D638: its default, never picked:
// a git repository with a commit), with a setup command that waits for a gate file. New session there (the sidebar's
// "+", New, Alt N) opens the env menu under its button (This folder / New worktree / Worktree settings…; Esc closes it,
// nothing made), whose Worktree settings… opens the sheet (a glass sheet, the base focused); origin/main as the base, a fetch first, a
// branch name; Create: the session opens, the header's pill says the setup command runs (the running command's bar
// too), then the branch; the file only origin/main has is there. The home's environment chip's "Worktree settings…"
// opens the same sheet whose Apply keeps the choices for this tab's next session there (Stage 10.8d: with ten more
// branches its base is the search list, the first session's branch's row saying that session; the copy's preview says
// the ignored .env). The project goes (rule 11).
import { expect } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, setValue, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

let made: { pid: string; gate: string; repo: string; other: string; git: (cwd: string, ...args: string[]) => void } | undefined;
const H = (base: string) => ({ origin: base, "content-type": "application/json" });
const PILL = `document.getElementById("wt-pill")`, BRANCH = `document.getElementById("wt-branch")`;
const SHEET = `(document.getElementById("wts-sheet") || { hidden: true })`;
/**
 * (Stage 12.4k) The base's open search list (#<id>-q's box, .wts-pop) whole on the screen: a point 8 px in from each of
 * its corners is on the screen and hits the list itself — not cut by the sheet's or the settings' scrolling panel (a
 * glass panel: overflow auto, backdrop-filter), not under anything. "" when whole, else what was cut. `scroll`: on a
 * phone the list is in the flow (the sheet scrolls): scrolled to first.
 */
const whole = (q: string, scroll = false) => `(() => {
  const n = document.getElementById(${JSON.stringify(q)})?.closest(".wts-pop");
  if (!n) return "no list";
  if (${scroll}) n.scrollIntoView({ block: "nearest" });
  const r = n.getBoundingClientRect(), i = 8;
  const bad = [[r.left + i, r.top + i], [r.right - i, r.top + i], [r.left + i, r.bottom - i], [r.right - i, r.bottom - i]]
    .filter(([x, y]) => x < 0 || y < 0 || x > innerWidth || y > innerHeight || !n.contains(document.elementFromPoint(x, y)));
  return bad.length ? JSON.stringify({ list: [r.left, r.top, r.right, r.bottom].map(Math.round), screen: [innerWidth, innerHeight], cut: bad.map((p) => p.map(Math.round)) }) : "";
})()`;
/** (Stage 12.4k) Settings > Projects > `pid`'s Worktree group open; its base's id. */
async function settingsBase(page: Parameters<E2EStep["run"]>[0]["page"], pid: string): Promise<string> {
  await page.eval(`__piayn.openSettings("projects")`);
  const row = `.sp-row[data-project="${pid}"]`;
  await page.until(`!!document.querySelector('${row} [data-act="worktree"]')`, "the project's row");
  await page.eval(`(document.querySelector('${row} .wts-group') || document.querySelector('${row} [data-act="worktree"]').click(), true)`);
  await page.until(`(document.querySelector('${row} [data-wt="base"]') || {}).tagName === "BUTTON" && !document.querySelector('${row} [data-wt="base"]').disabled`, "its base's search trigger");
  return page.eval<string>(`document.querySelector('${row} [data-wt="base"]').id`);
}

export default [
  {
    name: "worktree-setup (Stage 10.3e): a project that asks (by default, Stage 12.4m) — New session opens its menu under the button, Worktree settings… the sheet; a remote base fetched first, a branch name; Create: the pill says the setup command runs, then the branch",
    timeout: 45_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const root = join(ctx.tmp, "wts"), repo = join(root, "repo"), bare = join(root, "origin.git"), other = join(root, "other"), gitHome = join(root, "home"), gate = join(root, "gate");
      for (const d of [repo, gitHome, gate]) mkdirSync(d, { recursive: true });
      const git = (cwd: string, ...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      };
      writeFileSync(join(repo, "a.txt"), "a\n");
      for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) git(repo, ...a);
      git(root, "clone", "-q", "--bare", repo, bare);
      git(repo, "remote", "add", "origin", bare);
      git(repo, "fetch", "-q", "origin");
      // origin/main gets a commit the checkout has not fetched yet: only a fetch brings it
      git(root, "clone", "-q", bare, other);
      writeFileSync(join(other, "remote-only.txt"), "r\n");
      for (const a of [["add", "-A"], ["commit", "-qm", "ahead"], ["push", "-q", "origin", "main"]]) git(other, ...a);
      // (Stage 10.8d) an ignored env file: the next step's copy preview (written before any sheet asks: an answer is kept 10 s)
      writeFileSync(join(repo, ".env"), "KEY=1\n");
      appendFileSync(join(repo, ".git", "info", "exclude"), ".env\n");
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H(base), body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      made = { pid, gate, repo, other, git };
      const setup = `i=0; while [ ! -e ${JSON.stringify(join(gate, "open"))} ] && [ $i -lt 1500 ]; do sleep 0.02; i=$((i+1)); done; echo set > setup-ran.txt`;
      const s = await fetch(`${base}/api/projects/${pid}/worktree`, { method: "POST", headers: H(base), body: JSON.stringify({ setup: { command: setup } }) });
      expect([s.status, (await s.json() as any).settings.env]).toEqual([200, "ask"]); // (Stage 12.4m, D638: never picked, a repository with a commit)
      await page.eval(`__piayn.loadProjects().then(__piayn.renderSessions)`);
      // (the sidebar's +, New session, Alt N: newSession(pid, its button) — a project with no session yet has no group head)
      const before = await page.eval<string>(`__piayn.current`);
      const MENU = `document.getElementById("new-env-menu")`, NEW = `[...document.querySelectorAll("#new, #new-top")].find((b) => b.getBoundingClientRect().width > 0)`;
      const openMenu = `(__piayn.newSession(${JSON.stringify(pid)}, ${NEW}), true)`;
      await page.eval(openMenu);
      await page.until(`!!${MENU} && !${MENU}.hidden && document.activeElement === ${MENU}.querySelector('[data-act="here"]')`, "the env menu, This folder focused");
      expect(await page.eval<[string[], boolean, string]>(`[[...${MENU}.querySelectorAll("button")].map((b) => b.textContent), ${MENU}.getBoundingClientRect().top >= ${NEW}.getBoundingClientRect().bottom - 1, ${NEW}.getAttribute("aria-expanded")]`))
        .toEqual([[await tr(page, "home.envHere"), await tr(page, "home.envWorktree"), await tr(page, "home.envSettings")], true, "true"]);
      await page.key("ArrowDown", "ArrowDown", 40);
      expect(await page.eval<string>(`document.activeElement.dataset.act`)).toBe("worktree");
      await page.key("Escape", "Escape", 27);
      await page.until(`${MENU}.hidden && document.activeElement === ${NEW} && ${SHEET}.hidden`, "Esc: closed, the focus back on New session, nothing made");
      expect(await page.eval<string>(`__piayn.current`)).toBe(before);
      await page.eval(openMenu);
      await page.until(`!${MENU}.hidden`, "the env menu again");
      await page.eval(`${MENU}.querySelector('[data-act="settings"]').click()`);
      await page.until(`!${SHEET}.hidden && !!document.getElementById("wts-base") && document.activeElement === document.getElementById("wts-base")`, "the sheet, its base focused");
      expect(await page.eval<[string, boolean, string]>(`[__piayn.current, getComputedStyle(${SHEET}.querySelector(".cf-panel")).backdropFilter !== "none", document.getElementById("wts-title").textContent]`))
        .toEqual([before, true, await tr(page, "worktree.sheet.title")]);
      await page.until(`!!document.querySelector('#wts-base option[value="ref:refs/remotes/origin/main"]')`, "the remote branches");
      await page.eval(setValue("#wts-base", "ref:refs/remotes/origin/main", { events: ["change"] }));
      await page.until(`!!document.getElementById("wts-fetch") && document.getElementById("wts-carry").disabled`, "a fetch offered, no carry");
      await page.eval(`document.getElementById("wts-fetch").click()`);
      await page.eval(setValue("#wts-branch", "wts/one", { events: ["input"] }));
      await page.eval(`document.getElementById("wts-go").click()`);
      await page.until(`${SHEET}.hidden || !document.getElementById("wts-err").hidden`, "made, or a refusal");
      expect(await page.eval<string>(`${SHEET}.hidden ? "" : document.getElementById("wts-err").textContent`)).toBe("");
      await page.until(`${SHEET}.hidden && __piayn.current !== ${JSON.stringify(before)} && ${PILL}.classList.contains("preparing")`, "the session open, preparing");
      const id = await page.eval<string>(`__piayn.current`);
      const step = await tr(page, "worktree.step.setup");
      // (Stage 10.6au) a list refresh answered while the setup command runs (the gate holds it) keeps the pill preparing:
      // the server says the worktree is being made until the make ends, not the branch it attached first (macOS run
      // 48047528393: a late refresh's row said piayn/<id>, the pill showed it with the command still running)
      for (let i = 0; ; i++) {
        const st = await (await fetch(`${base}/api/sessions/${id}/state`, { headers: { origin: base } })).json() as any;
        if (st.worktreeStep === "setup" && st.shell?.running) break;
        if (i > 750) throw new Error(`the server never ran the setup command: ${JSON.stringify({ step: st.worktreeStep, pending: st.worktreePending, worktree: st.worktree })}`);
        await Bun.sleep(20);
      }
      await page.eval(`__piayn.refreshSessions().then(() => true)`);
      // (Stage 10.6u) a wait that runs out says what the page showed, and opens the gate: the setup command ends, the next
      // step does not fail for this one (macOS runner, run 47981613389: 50 s here, then the list never settled)
      await page.until(`${BRANCH}.textContent === ${JSON.stringify(step)} && !document.getElementById("shell-bar").hidden`, "the pill: the setup command runs; its bar with Stop", 20_000).catch(async (e: any) => {
        writeFileSync(join(gate, "open"), "");
        const shown = await page.eval(`JSON.stringify({ current: __piayn.current, pill: ${PILL}.className, branch: ${BRANCH}.textContent, bar: document.getElementById("shell-bar").hidden ? null : document.getElementById("shell-bar").textContent.slice(0, 40), row: __piayn.sessionList.find((s) => s.id === __piayn.current) || null })`).catch(() => "(no answer)");
        throw new Error(`${e?.message ?? e}; the page showed ${shown}`);
      });
      writeFileSync(join(gate, "open"), "");
      await page.until(`!${PILL}.classList.contains("preparing") && ${BRANCH}.textContent === "wts/one"`, "the pill: the branch", 20_000);
      const wt = join(repo, ".piayn", "worktrees", id);
      expect([existsSync(join(wt, "remote-only.txt")), existsSync(join(wt, "setup-ran.txt"))]).toEqual([true, true]);
    },
  },
  {
    name: "worktree-setup: the home's Worktree settings… — the same sheet (Stage 10.8d: past 9 branches the search list, a row's gray line says the session using it; the copy's preview), Apply keeps its choices for this tab's next session there",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      if (!made) throw new Error("no project from the step before");
      const { pid, repo, git } = made;
      // (Stage 10.8d) ten more branches: a search list
      for (let i = 0; i < 10; i++) git(repo, "branch", `more-${i}`);
      const sid = await page.eval<string>(`(__piayn.sessionList.find((s) => s.worktree && s.worktree.branch === "wts/one") || {}).id || ""`);
      // (the step before's session: listed with its branch, the list's refresh done — a refresh after the home showed
      // would open its first row again)
      await page.until(`!__piayn.busy && __piayn.sessionList.some((s) => s.worktree && s.worktree.branch === "wts/one") && __piayn.changeLooks.size === 0`, "the list settled");
      await page.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
      await page.until(`document.documentElement.dataset.view === "empty" && !!document.getElementById("hm-proj")`, "the home's row", 15_000);
      // (each in one eval: the row is there when it is pressed)
      const press = (sel: string) => `(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (b) b.click(); return !!b; })()`;
      await page.until(press("#hm-proj"), "the project chip pressed");
      await page.until(press(`#hm-proj-menu [data-key="${pid}"]`), "the project picked");
      await page.until(press("#hm-env"), "the environment chip pressed");
      await page.until(press('#hm-env-menu [data-key="settings"]'), "Worktree settings… pressed");
      await page.until(`!${SHEET}.hidden && !!document.getElementById("wts-go") && !document.getElementById("wts-go").disabled`, "the sheet");
      expect(await page.eval<string>(`document.getElementById("wts-go").textContent`)).toBe(await tr(page, "worktree.sheet.apply"));
      // the base: a search list; the step before's branch says its session
      await page.until(`document.getElementById("wts-base").tagName === "BUTTON"`, "the base's search trigger");
      await page.eval(`document.getElementById("wts-base").click()`);
      await page.until(`!!document.getElementById("wts-base-q")`, "the search box");
      // (Stage 12.4k) the list whole: not cut at the sheet's left and bottom edges (its base row wraps at 1280 px)
      expect(await page.eval<string>(whole("wts-base-q"))).toBe("");
      await page.eval(setValue("#wts-base-q", "wts/one", { events: ["input"] }));
      const inUse = await tr(page, "worktree.base.inSession", { id: sid });
      await page.until(`[...document.querySelectorAll("#wts-base-lb [role=option]")].some((o) => o.querySelector(".wts-opt-name")?.textContent === "wts/one" && (o.querySelector(".wts-opt-hint")?.textContent || "").startsWith(${JSON.stringify(inUse + " · ")}))`, "wts/one's row: its session, its time");
      expect(await page.eval<string>(`getComputedStyle(document.querySelector("#wts-base-lb .wts-opt-hint")).whiteSpace`)).toBe("nowrap");
      await page.eval(`document.getElementById("wts-base-q").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
      await page.until(`!document.getElementById("wts-base-q") && !${SHEET}.hidden`, "the list closed, the sheet open");
      // the copy's preview: on, it says the one ignored env file
      await page.eval(`(document.getElementById("wts-copy").checked || document.getElementById("wts-copy").click(), true)`);
      const one = await tr(page, "worktree.copy.preview", { count: 1, size: "6 B" });
      await page.until(`(document.querySelector("#wts-sheet details.wts-prev summary") || {}).textContent === ${JSON.stringify(one)}`, "the copy's preview");
      await page.eval(`document.querySelector("#wts-sheet details.wts-prev summary").click()`);
      expect(await page.eval<[string, string, string]>(`(() => { const li = document.querySelector("#wts-sheet .wts-prev-list li"); return [li.querySelector(".wts-prev-path").textContent, li.querySelector(".wts-prev-size").textContent, getComputedStyle(li).fontFamily.includes("mono") ? "mono" : "sans"]; })()`))
        .toEqual([".env", "6 B", "sans"]);
      await page.eval(setValue("#wts-branch", "wts/two", { events: ["input"] }));
      await page.eval(`document.getElementById("wts-go").click()`);
      await page.until(`${SHEET}.hidden && __piayn.homeEnv && __piayn.homeEnv.pid === ${JSON.stringify(pid)} && __piayn.homeEnv.env === "worktree" && __piayn.homeEnv.opts.branch === "wts/two"`, "kept for the next session");
      expect(await page.eval<string>(`document.getElementById("hm-env").textContent`)).toBe(await tr(page, "home.envWorktree"));
      await page.eval(`(__piayn.homeEnv = null, true)`);
      // (Stage 12.4k) the same list in Settings > Projects > Worktree: whole too
      const sb = await settingsBase(page, pid);
      // (Stage 12.4s) the New sessions row's hint: what ask does, the default
      expect(await page.eval<string>(`document.querySelector('.sp-row[data-project="${pid}"] [data-wt="env"]').closest(".wts-row").querySelector(".field-hint").textContent`)).toBe(await tr(page, "settings.projects.wt.envHint"));
      await page.eval(`document.getElementById(${JSON.stringify(sb)}).click()`);
      await page.until(`!!document.getElementById(${JSON.stringify(sb + "-q")})`, "the settings' search box");
      expect(await page.eval<string>(whole(sb + "-q"))).toBe("");
      await page.eval(`document.getElementById(${JSON.stringify(sb + "-q")}).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
      await page.until(`!document.getElementById(${JSON.stringify(sb + "-q")})`, "the settings' list closed");
      await page.eval(`__piayn.closeSettings()`);
    },
  },
  {
    name: "worktree-setup (Stage 11.1n, D572): at 390 px, the base's Fetch brings a new remote branch into the sheet's list; the session's branch picker's Fetch too, its remote row picked: the worktree on the local branch tracking it",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      if (!made) throw new Error("no project from the step before");
      const { pid, other, git } = made;
      const fits = (sel: string) => `(() => { const n = document.querySelector(${JSON.stringify(sel)}); const r = n.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5 && n.scrollWidth <= n.clientWidth + 1; })()`;
      git(other, "switch", "-q", "-c", "fresh");
      writeFileSync(join(other, "fresh.txt"), "f\n");
      for (const a of [["add", "-A"], ["commit", "-qm", "fresh"], ["push", "-q", "origin", "fresh"]]) git(other, ...a);
      await page.until(`!__piayn.busy && __piayn.changeLooks.size === 0`, "the page idle");
      const sid = await page.eval<string>(`(__piayn.sessionList.find((s) => s.worktree && s.worktree.branch === "wts/one") || {}).id || ""`);
      expect(sid).not.toBe("");
      await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        // the sheet's Fetch (Stage 12.4m: no button named, at 390 px the env menu shows under the top bar's New session,
        // inside the screen; its Worktree settings… opens the sheet)
        await page.eval(`(__piayn.newSession(${JSON.stringify(pid)}), true)`);
        await page.until(`!document.getElementById("new-env-menu").hidden`, "the env menu");
        expect(await page.eval<boolean>(`${fits("#new-env-menu")} && document.getElementById("new-env-menu").getBoundingClientRect().top >= document.getElementById("new-top").getBoundingClientRect().bottom - 1`)).toBe(true);
        await page.eval(`document.querySelector('#new-env-menu [data-act="settings"]').click()`);
        await page.until(`!${SHEET}.hidden && !!document.getElementById("wts-base-fetch") && !document.getElementById("wts-base-fetch").disabled`, "the sheet with Fetch");
        expect(await page.eval<boolean>(`${fits("#wts-sheet .cf-panel")} && ${fits("#wts-base-fetch")}`)).toBe(true);
        await page.eval(`document.getElementById("wts-base-fetch").click()`);
        await page.until(`!document.getElementById("wts-base-fetch").disabled && !document.getElementById("wts-base-fetch-err")`, "fetched, no refusal", 15_000);
        await page.eval(`document.getElementById("wts-base").click()`);
        await page.until(`!!document.getElementById("wts-base-q")`, "the search box");
        expect(await page.eval<string>(whole("wts-base-q", true))).toBe("");
        await page.eval(setValue("#wts-base-q", "origin/fresh", { events: ["input"] }));
        await page.until(`[...document.querySelectorAll("#wts-base-lb [role=option] .wts-opt-name")].some((o) => o.textContent === "origin/fresh")`, "origin/fresh in the sheet's list");
        await page.eval(`document.getElementById("wts-base-q").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
        await page.eval(`document.getElementById("wts-close").click()`);
        await page.until(`${SHEET}.hidden`, "the sheet closed");
        // (Stage 12.4k) the settings' list at 390 px: whole too
        const sb = await settingsBase(page, pid);
        await page.eval(`document.getElementById(${JSON.stringify(sb)}).click()`);
        await page.until(`!!document.getElementById(${JSON.stringify(sb + "-q")})`, "the settings' search box");
        expect(await page.eval<string>(whole(sb + "-q", true))).toBe("");
        await page.eval(`document.getElementById(${JSON.stringify(sb + "-q")}).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
        await page.eval(`__piayn.closeSettings()`);
        // the session's picker: Fetch (already fetched: nothing new, no refusal), its remote row picked
        git(other, "push", "-q", "origin", "fresh:fresh2");
        await page.eval(`(__piayn.openSession(${JSON.stringify(sid)}), true)`);
        await page.until(`__piayn.current === ${JSON.stringify(sid)} && !document.getElementById("wt-pill").hidden && document.getElementById("wt-branch").textContent === "wts/one"`, "the session, its pill", 15_000);
        await page.eval(`document.getElementById("wt-pill").click()`);
        await page.until(`!document.getElementById("branch-picker").hidden && !!document.getElementById("bp-fetch") && document.querySelectorAll("#bp-list .bp-opt").length > 0`, "the branch picker");
        expect(await page.eval<boolean>(`${fits("#branch-picker .bp-panel")} && ${fits("#bp-fetch")} && ${fits("#bp-close")}`)).toBe(true);
        await page.eval(`document.getElementById("bp-fetch").click()`);
        await page.until(`!document.getElementById("bp-fetch").disabled && [...document.querySelectorAll("#bp-list .bp-remote .bp-name")].some((n) => n.textContent === "origin/fresh2")`, "origin/fresh2 in the remote group", 15_000);
        expect(await page.eval<[boolean, string]>(`[document.getElementById("bp-msg").hidden, document.querySelector("#bp-list .bp-group").textContent]`)).toEqual([true, await tr(page, "branch.remote")]);
        await page.eval(`[...document.querySelectorAll("#bp-list .bp-remote")].find((li) => li.querySelector(".bp-name").textContent === "origin/fresh2").click()`);
        await page.until(`document.getElementById("branch-picker").hidden && document.getElementById("wt-branch").textContent === "fresh2"`, "switched: the pill says fresh2", 15_000);
        expect(page.errors).toEqual([]);
      } finally { await viewport(page, null); }
    },
  },
  {
    name: "worktree-setup: the project goes (rule 11)",
    async run(ctx) {
      const { page } = ctx;
      if (!made) return;
      const { pid, gate } = made;
      writeFileSync(join(gate, "open"), "");
      await page.eval(`(__piayn.homeEnv = null, true)`);
      const base = ctx.fragSrv.base;
      await page.until(`!__piayn.busy && !__piayn.sending`, "the page idle");
      await page.eval(`__piayn.newSession(__piayn.projects.find((p) => p.id !== ${JSON.stringify(pid)} && p.available !== false).id)`);
      await page.until(`!!__piayn.current && __piayn.sessionProjects[__piayn.current] !== ${JSON.stringify(pid)}`, "a session of another project open");
      await page.until(`__piayn.changeLooks.size === 0`, "the page's Changes counts answered");
      const r = await fetch(`${base}/api/projects/${pid}/remove`, { method: "POST", headers: H(base), body: JSON.stringify({ sessions: "delete" }) });
      expect(r.status).toBe(200);
      made = undefined;
      await page.eval(`__piayn.loadProjects().then(__piayn.renderSessions)`);
    },
  },
] satisfies E2EStep[];
