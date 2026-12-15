// Stage 11.9z (D604): the cleanup sheet's third kind, worktrees and branches no session uses (GET/POST /api/cleanup/git,
// web/features/cleanup/GitBody.tsx), in Chrome. The module makes its own git repository as a project with a session in
// its own worktree (open, so the sheet starts on its project) and, with git from the test process: a dirty worktree
// inside that session's worktree (a live session's: no box, "remove it in a terminal"), a clean worktree outside piayn's
// folder (ticked), a record whose folder is gone, piayn/9001 (all on main: ticked) and piayn/9002 (a commit only there:
// not ticked; ticked, its loss in red). Settings > Projects' card's third button opens it; Clean up records prunes the
// record; Remove picked asks in the sheet with the totals, removes the three, says so and looks again; Esc closes it.
// Its last step removes the project (rule 11).
import { expect } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, tr, type E2EStep } from "../helpers/e2e.ts";

let made: { sid: string; pid: string } | undefined;
const H = (base: string) => ({ origin: base, "content-type": "application/json" });
const ROW = (k: string) => `document.querySelector('#cu-body .cu-grow[data-key="${k}"]')`;
const notes = `[...document.querySelectorAll("#cu-body .cu-note")].map((p) => p.textContent)`;

export default [
  {
    name: "cleanup-git (Stage 11.9z): the card's third button opens the project's worktrees and branches; the clean and safe ones ticked; a commit's loss in red; Remove picked asks, removes them and looks again; Clean up records",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const repo = join(ctx.tmp, "cg-repo"), gitHome = join(ctx.tmp, "cg-home");
      for (const d of [repo, gitHome]) mkdirSync(d, { recursive: true });
      const git = (cwd: string, ...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
        return r.stdout.toString().trim();
      };
      writeFileSync(join(repo, "a.txt"), "x\n");
      writeFileSync(join(repo, ".gitignore"), ".worktrees/\n.pi/\n");
      for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) git(repo, ...a);
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H(base), body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      // (Stage 12.4m, D638: a repository with a commit asks by default; the next step's New session lands here) this folder, picked
      expect((await fetch(`${base}/api/projects/${pid}/worktree`, { method: "POST", headers: H(base), body: JSON.stringify({ env: "here" }) })).status).toBe(200);
      const s = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: H(base), body: JSON.stringify({ projectId: pid, worktree: true }) })).json() as any;
      const sid = String(s.id), wt = join(repo, ".piayn", "worktrees", sid);
      made = { sid, pid };
      git(wt, "worktree", "add", "-q", ".worktrees/case", "-b", "fix/case");
      writeFileSync(join(wt, ".worktrees/case/a.txt"), "changed\n");
      git(repo, "worktree", "add", "-q", ".pi/wt/beta", "-b", "beta");
      const gone = join(ctx.tmp, "cg-gone");
      git(repo, "worktree", "add", "-q", "--detach", gone);
      rmSync(gone, { recursive: true, force: true });
      git(repo, "branch", "piayn/9001", "main");
      git(repo, "checkout", "-q", "-b", "piayn/9002");
      writeFileSync(join(repo, "b.txt"), "only here\n");
      git(repo, "add", "-A");
      git(repo, "commit", "-qm", "only on 9002");
      git(repo, "checkout", "-q", "main");
      // the session open: the sheet starts on its project
      await page.eval(`location.hash = ${JSON.stringify(`#${sid}`)}`);
      await page.until(`!!document.querySelector('#sessions .s-row[data-id="${sid}"].active')`, "the worktree session open");
      await page.eval(`__piayn.openSettings("projects")`);
      await page.until(`!!document.getElementById("cu-open-git") && document.getElementById("cu-open-git").getClientRects().length > 0`, "the card's third button");
      await page.eval(`(() => { const b = document.getElementById("cu-open-git"); b.focus(); b.click(); })()`);
      await page.until(`!document.getElementById("cu-sheet").hidden && document.querySelectorAll("#cu-body .cu-grow").length >= 4`, "the sheet with the rows");
      expect(await page.eval<string>(`document.getElementById("cu-title").textContent`)).toBe(await tr(page, "cleanup.gitTitle"));
      expect(await page.eval<string>(`document.getElementById("cu-git-project").value`)).toBe(pid);
      const rows = await page.eval<[string, string, boolean | null][]>(`[...document.querySelectorAll("#cu-body .cu-grow")].map((r) => [r.dataset.key.startsWith("piayn/") ? r.dataset.key : r.querySelector(".cu-gpath").title, r.dataset.remove, r.querySelector("input") ? r.querySelector("input").checked : null])`);
      expect(rows).toEqual([
        [`.piayn/worktrees/${sid}/.worktrees/case`, "manual", null],
        [".pi/wt/beta", "clean", true],
        ["piayn/9001", "safe", true],
        ["piayn/9002", "confirm", false],
      ]);
      const recs = await tr(page, "cleanup.gitRecords", { count: 1 });
      expect(await page.eval<string>(`document.getElementById("cu-git-records").textContent`)).toContain(recs);
      // the record whose folder is gone: pruned at once (then the look again, its picks as at first)
      await page.eval(`document.querySelector('#cu-body [data-cu="prune"]').click()`);
      const pruned = await tr(page, "cleanup.gitPruned");
      await page.until(`${notes}.includes(${JSON.stringify(pruned)}) && !document.getElementById("cu-git-records")`, "the record cleaned up");
      await page.until(`!!${ROW("piayn/9002")} && document.querySelectorAll("#cu-body .cu-grow").length === 4`, "the rows again");
      // the commit's loss in red when ticked; the totals in the question
      await page.eval(`${ROW("piayn/9002")}.querySelector("input").click()`);
      const loss = await tr(page, "cleanup.gitLossCommits", { count: 1 });
      await page.until(`${ROW("piayn/9002")}.querySelector(".cu-gloss")?.textContent === ${JSON.stringify(loss)}`, "the loss under the row");
      await page.eval(`document.querySelector('#cu-body [data-cu="git"]').click()`);
      await page.until(`!!document.querySelector("#cu-body .cu-ask") && document.activeElement === document.getElementById("cu-no")`, "asked, Cancel focused");
      expect(await page.eval<string>(`document.querySelector("#cu-body .cu-ask").textContent`)).toContain(await tr(page, "cleanup.gitAsk", { wt: 1, br: 2 }));
      await page.eval(`document.querySelector('#cu-body [data-cu="yes"]').click()`);
      const done = await tr(page, "cleanup.gitDone", { count: 3 });
      await page.until(`${notes}.includes(${JSON.stringify(done)}) && document.querySelectorAll("#cu-body .cu-grow").length === 1`, "removed; the look again");
      // (an outside worktree's branch is not piayn's: it stays, D604)
      expect([existsSync(join(repo, ".pi/wt/beta")), git(repo, "branch", "--list", "piayn/9001", "piayn/9002", "beta"), existsSync(join(wt, ".worktrees/case/a.txt"))]).toEqual([false, "beta", true]);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("cu-sheet").hidden && document.activeElement === document.getElementById("cu-open-git")`, "Esc closed it, the focus back on the card's button");
    },
  },
  {
    name: "cleanup-git (Stage 11.9z): what is left removed (the project and its session)",
    async run(ctx) {
      if (!made) return;
      const base = ctx.fragSrv.base, { sid, pid } = made;
      // (Stage 12.3w, rule 11) the page leaves Settings > Projects and the project's session first: a new session in the
      // fragment server's own project, in a document of its own (what the old one still asked for goes with it), and no
      // changes count under way. Removed under the open tab, a row's SYSTEM.md lines asked after the removal (a showing of
      // the tab as the step began: its list, then the lines) were answered 404, a console error (CI run 49216362931, macOS)
      try {
        await freshSession(ctx);
        await ctx.page.until(`__piayn.changeLooks.size === 0`, "the page's Changes counts answered");
      } finally {
        made = undefined;
        const del = (await fetch(`${base}/api/sessions/${sid}/delete`, { method: "POST", headers: H(base), body: "{}" })).status;
        const rm = (await fetch(`${base}/api/projects/${pid}/remove`, { method: "POST", headers: H(base), body: JSON.stringify({ sessions: "delete" }) })).status;
        expect([[200, 404].includes(del), rm]).toEqual([true, 200]);
      }
    },
  },
] satisfies E2EStep[];
