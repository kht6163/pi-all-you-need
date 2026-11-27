// Stage 6.0k (D333): what a delete loses with a worktree, in Chrome (public/app.d/cleanup.js). The module makes its own
// git repository (its .gitignore ignores env files) as a project with a session in its own worktree, from the test
// process, and changes a file, adds one and an env file in that worktree. The session's ⋯ > Delete: the confirmation
// says the worktree folder goes (the branch stays), the 2 uncommitted changes and the env file that go with it (hook
// deleteConfirm 6: GET /api/sessions/:id/worktree, git in the sandbox); Cancel keeps it. The project's delete
// (deleteProject): the confirmation adds up its sessions' worktrees (GET /api/cleanup/worktrees); Delete deletes the
// project, the session and its worktree folder. Its last step removes what is left (rule 11).
import { expect } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, tr, type E2EStep } from "../helpers/e2e.ts";

let made: { sid: string; pid: string; wt: string } | undefined;
const ROW = (id: string) => `document.querySelector('#sessions .s-row[data-id="${id}"]')`;
const lines = `[...document.querySelectorAll("#cf-body p")].map((p) => [p.className, p.textContent])`;

export default [
  {
    name: "cleanup (Stage 6.0k): a worktree session's Delete says what goes with the folder (changes, an env file git ignores); Cancel keeps it",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base, H = { origin: base, "content-type": "application/json" };
      const repo = join(ctx.tmp, "cu-repo"), gitHome = join(ctx.tmp, "cu-home");
      for (const d of [repo, gitHome]) mkdirSync(d, { recursive: true });
      writeFileSync(join(repo, "a.txt"), "x\n");
      writeFileSync(join(repo, ".gitignore"), ".env*\n*.env\n");
      const git = (...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      };
      for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) git(...a);
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H, body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      const s = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: H, body: JSON.stringify({ projectId: pid, worktree: true }) })).json() as any;
      const sid = String(s.id), wt = join(repo, ".piayn", "worktrees", sid);
      made = { sid, pid, wt };
      writeFileSync(join(wt, "a.txt"), "x\ny\n");
      writeFileSync(join(wt, "b.txt"), "new\n");
      writeFileSync(join(wt, ".env"), "KEY=1\n");
      await page.eval(`location.hash = ${JSON.stringify(`#${sid}`)}`);
      await page.until(`!!${ROW(sid)} && ${ROW(sid)}.classList.contains("active")`, "the worktree session open, its row");
      await page.eval(`${ROW(sid)}.querySelector(".s-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden && !!document.querySelector('#session-menu [data-act="delete"]')`, "the session menu");
      await page.eval(`document.querySelector('#session-menu [data-act="delete"]').click()`);
      const note = await tr(page, "cleanup.wtNote", { branch: `piayn/${sid}` }), changes = await tr(page, "cleanup.wtChanges", { count: 2 }), env = await tr(page, "cleanup.wtEnv", { count: 1, paths: ".env" });
      await page.until(`!document.getElementById("confirm").hidden && ${lines}.some((l) => l[1] === ${JSON.stringify(env)})`, "the confirmation with the worktree's lines");
      const got = await page.eval<string[][]>(lines);
      expect(got.slice(1, 4)).toEqual([["cf-note", note], ["cf-warn", changes], ["cf-warn", env]]);
      await page.eval(`document.getElementById("cf-cancel").click()`);
      await page.until(`document.getElementById("confirm").hidden && ${layers(0)}`, "Cancel");
      expect([existsSync(join(wt, ".env")), (await fetch(`${base}/api/sessions/${sid}/state`)).status]).toEqual([true, 200]);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "cleanup (Stage 6.0k): the project's Delete adds up its sessions' worktrees; Delete deletes them",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      if (!made) throw new Error("no project from the step before");
      const { pid, wt } = made;
      await page.eval(`(deleteProject(projects.find((x) => x.id === ${JSON.stringify(pid)}), "sidebar"), true)`); // (not awaited: it waits for the answer)
      const total = await tr(page, "cleanup.total", { count: 1 }), changes = await tr(page, "cleanup.totalChanges", { count: 2 }), env = await tr(page, "cleanup.totalEnv", { count: 1 });
      await page.until(`!document.getElementById("confirm").hidden && ${lines}.some((l) => l[1] === ${JSON.stringify(env)})`, "the project's confirmation with the worktrees' lines");
      const got = await page.eval<string[][]>(lines);
      expect(got.slice(1, 4)).toEqual([["cf-note", total], ["cf-warn", changes], ["cf-warn", env]]);
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`document.getElementById("confirm").hidden && !projects.some((x) => x.id === ${JSON.stringify(pid)})`, "the project deleted");
      expect(existsSync(wt)).toBe(false);
      made = undefined;
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "cleanup (Stage 6.0k): what is left removed (the session, the project)",
    async run(ctx) {
      if (!made) return;
      const H = { origin: ctx.fragSrv.base, "content-type": "application/json" };
      await fetch(`${ctx.fragSrv.base}/api/sessions/${made.sid}/delete`, { method: "POST", headers: H, body: "{}" });
      await fetch(`${ctx.fragSrv.base}/api/projects/${made.pid}/remove`, { method: "POST", headers: H, body: JSON.stringify({ sessions: "delete" }) });
      made = undefined;
    },
  },
] satisfies E2EStep[];
