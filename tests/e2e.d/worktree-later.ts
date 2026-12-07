// Stage 6.8k (wave 6.8 U2, D365): a new session with "Own git worktree" opens before its worktree is made. The module
// makes its own git repository whose checkout waits: gated.txt has a smudge filter (required) that git runs while
// `git worktree add` checks it out, and that waits for a file the step makes (open: made; fail: the checkout fails).
// New session opens the session at once: the header's pill says the folder is being prepared (busy, its own words, not
// the project folder's branch); a message sent meanwhile is held by the server and the notice says it starts once the
// folder is ready; then event: worktree: the pill shows the session's branch, the message runs. A second one fails: the
// page leaves the session and the notice says why; the list drops it. Its last step removes the project (rule 11).
// (Stage 10.3d, D484: no browser-wide option any more — the first New asks for the worktree through the home's env
// pick for that project, __piayn.homeEnv, used up by that session; the second through the project's own setting, set
// in Settings > Projects > Worktree against the server's Stage 10.3a routes.)
import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, setValue, submit, tr, type E2EStep } from "../helpers/e2e.ts";

let made: { pid: string; gate: string } | undefined;
const WORKTREE = (pid: string) => `(__piayn.homeEnv = { pid: ${JSON.stringify(pid)}, env: "worktree" }, true)`;
const H = (base: string) => ({ origin: base, "content-type": "application/json" });
const PILL = `document.getElementById("wt-pill")`, BRANCH = `document.getElementById("wt-branch")`;
const NOTICE = `document.getElementById("notice")`;
/** The step's new session: newSession(pid) (not awaited by the eval: it resolves once the session opens). */
const NEW = (pid: string) => `(window.__wlId = undefined, __piayn.newSession(${JSON.stringify(pid)}).then((id) => { window.__wlId = id || "none"; }), true)`;
const NEW_ELSEWHERE = (pid: string) => `(window.__wlId = undefined, __piayn.newSession(__piayn.projects.find((p) => p.id !== ${JSON.stringify(pid)} && p.available !== false).id).then((id) => { window.__wlId = id || "none"; }), true)`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The gate's file `name` exists (the smudge got there): polled from the test process. */
async function gateAt(gate: string, name: string, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await Bun.file(join(gate, name)).exists())) { if (Date.now() > end) throw new Error(`the worktree's checkout did not reach the gate (${name})`); await sleep(20); }
}

export default [
  {
    name: "worktree-later (Stage 6.8k): New session opens before its worktree; the pill says it is being prepared; a message waits with a notice; then the branch",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const repo = join(ctx.tmp, "wl-repo"), gitHome = join(ctx.tmp, "wl-home"), gate = join(ctx.tmp, "wl-gate");
      for (const d of [repo, gitHome, gate]) mkdirSync(d, { recursive: true });
      writeFileSync(join(repo, ".gitattributes"), "gated.txt filter=gate\n");
      writeFileSync(join(repo, "gated.txt"), "gated\n");
      const git = (...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      };
      for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) git(...a);
      // (each checkout of gated.txt: "entered", then up to 120 s for "open" or "fail"; the step's own gate files)
      const g = JSON.stringify(gate);
      git("config", "filter.gate.smudge", `sh -c 'd=${g}; touch "$d/entered"; i=0; while [ ! -e "$d/open" ] && [ ! -e "$d/fail" ] && [ $i -lt 6000 ]; do sleep 0.02; i=$((i+1)); done; [ -e "$d/open" ] || exit 1; cat'`);
      git("config", "filter.gate.clean", "cat");
      git("config", "filter.gate.required", "true");
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H(base), body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      made = { pid, gate };
      await page.eval(`__piayn.loadProjects()`);
      await page.eval(WORKTREE(pid));
      await page.eval(NEW(pid));
      await page.until(`!!window.__wlId`, "the new session open");
      const id = await page.eval<string>(`window.__wlId`);
      const preparing = await tr(page, "worktree.preparing");
      await page.until(`__piayn.current === ${JSON.stringify(id)} && !${PILL}.hidden && ${PILL}.classList.contains("preparing")`, "the pill: preparing");
      expect(await page.eval<[string, string | null, string]>(`[${BRANCH}.textContent, ${PILL}.getAttribute("aria-busy"), ${PILL}.title]`)).toEqual([preparing, "true", await tr(page, "worktree.preparingTitle")]);
      expect(await page.eval<string>(`getComputedStyle(${PILL}.querySelector(".i")).animationName`)).toBe("spin");
      await gateAt(gate, "entered");
      // the branch picker stays shut while the folder is made
      await page.eval(`${PILL}.click()`);
      expect(await page.eval<boolean>(`!document.getElementById("branch-picker") || document.getElementById("branch-picker").hidden`)).toBe(true);
      // a message: held by the server until the folder is made; the notice says so
      await submit(page, "hello while it is prepared");
      const waits = await tr(page, "worktree.sendWaits");
      await page.until(`__piayn.sending && !${NOTICE}.hidden && ${NOTICE}.textContent === ${JSON.stringify(waits)}`, "the notice: it starts once the folder is ready");
      writeFileSync(join(gate, "open"), "");
      await page.until(`!${PILL}.classList.contains("preparing") && ${BRANCH}.textContent === ${JSON.stringify(`piayn/${id}`)} && !${PILL}.hasAttribute("aria-busy")`, "the pill: the session's branch");
      await page.until(`!__piayn.sending && (${NOTICE}.hidden || ${NOTICE}.textContent !== ${JSON.stringify(waits)})`, "the message taken, the notice gone");
      await page.until(`!__piayn.busy && [...document.querySelectorAll("#col .msg-user")].some((m) => m.textContent.includes("hello while it is prepared"))`, "the message in the log");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "worktree-later (Stage 6.8k): a worktree that cannot be made: the page leaves the session, the notice says why, the list drops it",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      if (!made) throw new Error("no project from the step before");
      const { pid, gate } = made;
      for (const f of ["entered", "open"]) await Bun.file(join(gate, f)).delete().catch(() => {});
      // (Stage 10.3d, D484) this time the project's own setting: Settings > Projects > its Worktree group, New session
      // = New worktree, saved at once (the server's settings, the page's row); New then follows it with no pick
      await page.eval(`__piayn.openSettings("projects")`);
      const row = `.sp-row[data-project="${pid}"]`;
      await page.until(`!!document.querySelector('${row} [data-act="worktree"]')`, "the project's row");
      await page.eval(`document.querySelector('${row} [data-act="worktree"]').click()`);
      await page.until(`!!document.querySelector('${row} .wts-group [data-wt="env"]') && !document.querySelector('${row} [data-wt="env"]').disabled`, "its Worktree group");
      await page.eval(setValue(`${row} [data-wt="env"]`, "worktree", { events: ["change"] }));
      await page.until(`(__piayn.projects.find((p) => p.id === ${JSON.stringify(pid)}).worktree || {}).env === "worktree" && !!document.querySelector('${row} .sp-wtenv')`, "saved: the row says New worktree");
      const got = await (await fetch(`${ctx.fragSrv.base}/api/projects/${pid}/worktree`, { headers: H(ctx.fragSrv.base) })).json() as any;
      expect([got.settings.env, got.support.ok]).toEqual(["worktree", true]);
      await page.eval(`__piayn.closeSettings()`);
      await page.until(`__piayn.homeEnv === null`, "no home pick");
      await page.eval(NEW(pid));
      await page.until(`!!window.__wlId`, "the new session open");
      const id = await page.eval<string>(`window.__wlId`);
      await page.until(`__piayn.current === ${JSON.stringify(id)} && ${PILL}.classList.contains("preparing")`, "the pill: preparing");
      await gateAt(gate, "entered");
      writeFileSync(join(gate, "fail"), "");
      const prefix = (await tr(page, "worktree.prepareFailed", { error: "\u0000" })).split("\u0000")[0]!;
      await page.until(`__piayn.current !== ${JSON.stringify(id)} && !${NOTICE}.hidden && ${NOTICE}.textContent.startsWith(${JSON.stringify(prefix)})`, "the session left, the notice with the reason");
      await page.until(`!__piayn.sessionList.some((s) => s.id === ${JSON.stringify(id)}) && !document.querySelector('#sessions .s-row[data-id="${id}"]')`, "the list without it");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "worktree-later: the project goes (rule 11), the option as it was",
    async run(ctx) {
      const { page } = ctx;
      if (!made) return;
      const { pid, gate } = made;
      writeFileSync(join(gate, "fail"), ""); // (a checkout still waiting ends)
      await page.eval(`(__piayn.homeEnv = null, true)`);
      const base = ctx.fragSrv.base;
      await page.until(`!__piayn.busy && !__piayn.sending`, "the page idle");
      // the page leaves the project's sessions first (their requests would 404 once they go): a new one elsewhere
      await page.eval(NEW_ELSEWHERE(pid));
      await page.until(`!!window.__wlId && __piayn.current === window.__wlId && __piayn.sessionProjects[__piayn.current] !== ${JSON.stringify(pid)}`, "a session of another project open");
      // (Stage 6.9o) and what it asked for them answered: the step before ends once the page has left the failed session,
      // and the list's refresh then opens its first row, the first step's session, whose opening counts its changes
      // (app.d/changes.js refreshChangeCount: git status in its worktree, about 50 ms); that look was often still under way
      // here, and removing the project killed its git: 404 (D360), a console error (5 of 20 runs). Its stream is closed
      // now, so nothing asks for it again (as pr-comment's cleanup, Stage 6.6l)
      await page.until(`__piayn.changeLooks.size === 0`, "the page's Changes counts answered");
      const r = await fetch(`${base}/api/projects/${pid}/remove`, { method: "POST", headers: H(base), body: JSON.stringify({ sessions: "delete" }) });
      expect(r.status).toBe(200);
      made = undefined;
      await page.eval(`__piayn.loadProjects().then(__piayn.renderSessions)`);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
