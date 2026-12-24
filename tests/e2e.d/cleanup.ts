// Stage 6.0k (D333): what a delete loses with a worktree, in Chrome (public/app.d/cleanup.js). The module makes its own
// git repository (its .gitignore ignores env files) as a project with a session in its own worktree, from the test
// process, and changes a file, adds one and an env file in that worktree. The session's ⋯ > Delete: the confirmation
// says the worktree folder goes (the branch stays), the 2 uncommitted changes and the env file that go with it (hook
// deleteConfirm 6: GET /api/sessions/:id/worktree, the project's git); Cancel keeps it. The project's delete
// (deleteProject): the confirmation adds up its sessions' worktrees (GET /api/cleanup/worktrees); Cancel keeps it.
// Stage 6.0l (D334): the archived sessions' cleanup sheet from Settings > Projects' card: that session and a second clean
// one archived; at 30 days none match, at any age both (the dirty one's marks, the warnings); Remove worktrees asks in
// the sheet (Esc goes back to the list), then removes both folders; Delete sessions deletes both; Esc closes the sheet,
// the focus back on the card's button. Its last step removes the project (rule 11). The fragment server's other modules
// archive no session (the step checks the sheet lists its two only, else it stops before acting).
// Stage 9.5g3 (D449): the two deleted sessions are in the trash (Settings > Projects' trash card, with its database
// line): Restore brings the second back, Delete for good (asked in the row) leaves the first being deleted.
import { expect } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, tr, type E2EStep } from "../helpers/e2e.ts";

let made: { sid: string; pid: string; wt: string; sid2?: string } | undefined;
const ROW = (id: string) => `document.querySelector('#sessions .s-row[data-id="${id}"]')`;
const lines = `[...document.querySelectorAll("#cf-body p")].map((p) => [p.className, p.textContent])`;
const notes = `[...document.querySelectorAll("#cu-body .cu-note")].map((p) => p.textContent)`;
const H = (base: string) => ({ origin: base, "content-type": "application/json" });

export default [
  {
    name: "cleanup (Stage 6.0k): a worktree session's Delete says what goes with the folder (changes, an env file git ignores); Cancel keeps it",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const repo = join(ctx.tmp, "cu-repo"), gitHome = join(ctx.tmp, "cu-home");
      for (const d of [repo, gitHome]) mkdirSync(d, { recursive: true });
      writeFileSync(join(repo, "a.txt"), "x\n");
      writeFileSync(join(repo, ".gitignore"), ".env*\n*.env\n");
      const git = (...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      };
      for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) git(...a);
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H(base), body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      const s = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: H(base), body: JSON.stringify({ projectId: pid, worktree: true }) })).json() as any;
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
    },
  },
  {
    name: "cleanup (Stage 6.0k): the project's Delete adds up its sessions' worktrees; Cancel keeps them",
    async run(ctx) {
      const { page } = ctx;
      if (!made) throw new Error("no project from the step before");
      const { pid, wt } = made;
      await page.eval(`(__piayn.deleteProject(__piayn.projects.find((x) => x.id === ${JSON.stringify(pid)}), "sidebar"), true)`); // (not awaited: it waits for the answer)
      const total = await tr(page, "cleanup.total", { count: 1 }), changes = await tr(page, "cleanup.totalChanges", { count: 2 }), env = await tr(page, "cleanup.totalEnv", { count: 1 });
      await page.until(`!document.getElementById("confirm").hidden && ${lines}.some((l) => l[1] === ${JSON.stringify(env)})`, "the project's confirmation with the worktrees' lines");
      const got = await page.eval<string[][]>(lines);
      expect(got.slice(1, 4)).toEqual([["cf-note", total], ["cf-warn", changes], ["cf-warn", env]]);
      await page.eval(`document.getElementById("cf-cancel").click()`);
      await page.until(`document.getElementById("confirm").hidden && __piayn.projects.some((x) => x.id === ${JSON.stringify(pid)})`, "kept");
      expect(existsSync(wt)).toBe(true);
    },
  },
  {
    name: "cleanup (Stage 6.0l): Settings > Projects' card opens the archived sessions' cleanup; 30 days: none, any: both; Remove worktrees asks in the sheet, then removes them; Delete sessions deletes them",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      if (!made) throw new Error("no project from the steps before");
      const base = ctx.fragSrv.base, { pid, sid, wt } = made;
      const s2 = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: H(base), body: JSON.stringify({ projectId: pid, worktree: true }) })).json() as any;
      const sid2 = String(s2.id), wt2 = join(wt, "..", sid2);
      made.sid2 = sid2;
      for (const x of [sid, sid2]) expect((await fetch(`${base}/api/sessions/${x}/archive`, { method: "POST", headers: H(base), body: JSON.stringify({ archived: true }) })).status).toBe(200);
      await page.eval(`__piayn.openSettings("projects")`);
      await page.until(`!!document.getElementById("cu-open") && document.getElementById("cu-open").getClientRects().length > 0`, "the card under the projects");
      await page.eval(`(() => { const b = document.getElementById("cu-open"); b.focus(); b.click(); })()`); // (a click focuses a button; .click() alone does not)
      const none = await tr(page, "cleanup.none");
      await page.until(`!document.getElementById("cu-sheet").hidden && ${notes}.includes(${JSON.stringify(none)})`, "the sheet at 30 days: none");
      expect(await page.eval(`document.getElementById("app").inert`)).toBe(true);
      await page.eval(`document.querySelector('#cu-body [data-ui-key="cu-days:0"]').click()`);
      await page.until(`document.querySelectorAll("#cu-body .cu-row").length === 2`, "any age: the two archived sessions");
      // only this module's sessions (else it stops before acting on another module's)
      expect(await page.eval<string[]>(`[...document.querySelectorAll("#cu-body .cu-row")].map((r) => r.dataset.id)`)).toEqual([sid, sid2]);
      expect(await page.eval<string[]>(`[...document.querySelectorAll('#cu-body .cu-row[data-id="${sid}"] .cu-badge')].map((b) => b.textContent)`)).toEqual([await tr(page, "cleanup.rowChanges", { count: 2 }), await tr(page, "cleanup.rowEnv", { count: 1 })]);
      const got = await page.eval<string[]>(notes);
      for (const want of [await tr(page, "cleanup.summary", { count: 2 }), await tr(page, "cleanup.totalChanges", { count: 2 }), await tr(page, "cleanup.totalEnv", { count: 1 })]) expect([want, got.includes(want)]).toEqual([want, true]);
      // Remove worktrees: asked in the sheet (Cancel focused); Esc goes back to the list
      await page.eval(`document.querySelector('#cu-body [data-cu="worktrees"]').click()`);
      await page.until(`!!document.querySelector("#cu-body .cu-ask") && document.activeElement === document.getElementById("cu-no")`, "asked, Cancel focused");
      expect(await page.eval(`document.querySelector("#cu-body .cu-ask").textContent.includes(${JSON.stringify(await tr(page, "cleanup.total", { count: 2 }))})`)).toBe(true);
      await page.key("Escape", "Escape", 27);
      await page.until(`!document.querySelector("#cu-body .cu-ask") && !document.getElementById("cu-sheet").hidden && document.activeElement === document.querySelector('#cu-body [data-cu="worktrees"]')`, "Esc: back to the list");
      await page.eval(`document.querySelector('#cu-body [data-cu="worktrees"]').click()`);
      await page.until(`!!document.querySelector('#cu-body [data-cu="yes"]')`, "asked again");
      await page.eval(`document.querySelector('#cu-body [data-cu="yes"]').click()`);
      const removed = await tr(page, "cleanup.doneWorktrees", { count: 2 });
      await page.until(`${notes}.includes(${JSON.stringify(removed)}) && document.querySelectorAll("#cu-body .cu-row").length === 2 && !document.querySelector("#cu-body .cu-wt")`, "the worktrees removed; the plan again");
      expect([existsSync(wt), existsSync(wt2), existsSync(join(wt, "..", ".."))]).toEqual([false, false, true]);
      // Delete sessions
      await page.eval(`document.querySelector('#cu-body [data-cu="sessions"]').click()`);
      await page.until(`!!document.querySelector('#cu-body [data-cu="yes"]')`, "asked to delete");
      await page.eval(`document.querySelector('#cu-body [data-cu="yes"]').click()`);
      const deleted = await tr(page, "cleanup.doneSessions", { count: 2 });
      await page.until(`${notes}.includes(${JSON.stringify(deleted)}) && ${notes}.includes(${JSON.stringify(none)})`, "the sessions deleted; none left");
      for (const x of [sid, sid2]) expect((await fetch(`${base}/api/sessions/${x}/state`)).status).toBe(404);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("cu-sheet").hidden && !document.getElementById("app").inert && document.activeElement === document.getElementById("cu-open")`, "Esc closed it, the focus back on the card's button");
    },
  },
  {
    name: "trash (Stage 9.5g3): Settings > Projects' trash card lists the two deleted sessions and the database line; Restore brings one back; Delete for good asks in the row, then it is being deleted; one whose worktree is a project's folder says it was not removed (Stage 13.2k)",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      if (!made?.sid2) throw new Error("no deleted sessions from the step before");
      const base = ctx.fragSrv.base, { sid, sid2 } = made;
      const row = (id: string) => `document.querySelector('#tr-body .tr-row[data-id="${id}"]')`;
      // (Stage 13.2k) one whose worktree is a project's folder, with a session (Stage 13.3a: it stays for good)
      const post = async (path: string, body: object = {}) => { const r = await fetch(`${base}${path}`, { method: "POST", headers: H(base), body: JSON.stringify(body) }); expect([path, r.ok]).toEqual([path, true]); return await r.json() as any; };
      const sid3 = String((await post("/api/sessions", { projectId: made.pid, worktree: true })).id), wt3 = join(made.wt, "..", sid3);
      const p3 = await post("/api/projects", { path: wt3 }), pid3 = String(p3.project?.id ?? p3.id);
      await post("/api/sessions", { projectId: pid3 });
      await post(`/api/sessions/${sid3}/delete`);
      await page.until(`!!document.getElementById("tr-open") && document.getElementById("tr-open").getClientRects().length > 0 && document.querySelectorAll("#tr-db .tr-db-line").length > 0`, "the trash card with its database line");
      expect(await page.eval<string>(`document.querySelector("#tr-db .tr-db-line").textContent`)).toMatch(/MB|KB/);
      await page.eval(`(() => { const b = document.getElementById("tr-open"); b.focus(); b.click(); })()`);
      await page.until(`!document.getElementById("tr-sheet").hidden && !!${row(sid)} && !!${row(sid2)}`, "the sheet with both deleted sessions");
      expect(await page.eval<string>(`${row(sid)}.querySelector(".tr-meta").textContent`)).toContain(await tr(page, "trash.left", { count: 6 }));
      // Restore the second: back in the list of sessions, out of the trash (its name read before: the answer can remove
      // the row before the step's next eval — Stage 11.6y, once on the macOS runner)
      const back = await tr(page, "trash.restored", { title: await page.eval<string>(`${row(sid2)}.querySelector(".tr-name").textContent`) });
      await page.eval(`${row(sid2)}.querySelector('[data-tr="restore"]').click()`);
      await page.until(`!${row(sid2)} && [...document.querySelectorAll("#tr-body .tr-note")].some((p) => p.textContent === ${JSON.stringify(back)})`, "restored");
      expect((await fetch(`${base}/api/sessions/${sid2}/state`)).status).toBe(200);
      // Delete for good the first: asked in its row (Cancel focused), then being deleted (no way left)
      await page.eval(`${row(sid)}.querySelector('[data-tr-ask="${sid}"]').click()`);
      await page.until(`!!${row(sid)}.querySelector(".tr-ask") && document.activeElement === document.getElementById("tr-no")`, "asked, Cancel focused");
      await page.eval(`${row(sid)}.querySelector('[data-tr="yes"]').click()`);
      await page.until(`!!${row(sid)} && ${row(sid)}.classList.contains("tr-gone") && !${row(sid)}.querySelector("button")`, "being deleted for good");
      expect((await fetch(`${base}/api/trash/${sid}/restore`, { method: "POST", headers: H(base), body: "{}" })).status).toBe(409);
      // (Stage 13.2k) the third for good: the result and its row say its worktree stayed, and why
      await page.eval(`${row(sid3)}.querySelector("[data-tr-ask]").click()`);
      await page.until(`!!${row(sid3)}.querySelector('[data-tr="yes"]')`, "asked");
      const title = await page.eval<string>(`${row(sid3)}.querySelector(".tr-name").textContent`);
      expect(await page.eval<string>(`${row(sid3)}.querySelector(".tr-ask .tr-note").textContent`)).toBe(await tr(page, "trash.askOne", { title }));
      await page.eval(`${row(sid3)}.querySelector('[data-tr="yes"]').click()`);
      const stayed = await tr(page, "trash.wtLeft", { why: await tr(page, "trash.why.project") });
      await page.until(`document.querySelector("#tr-body .tr-note.tr-done")?.textContent.endsWith(${JSON.stringify(stayed)}) && ${row(sid3)}?.querySelector(".tr-meta").textContent.endsWith(${JSON.stringify(stayed)})`, "the worktree said to have stayed, in the result and its row");
      expect([existsSync(wt3), await page.eval<boolean>(`(() => { const b = document.getElementById("tr-body"); return b.scrollWidth <= b.clientWidth; })()`)]).toEqual([true, true]);
      await post(`/api/projects/${pid3}/remove`, { sessions: "delete" });
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("tr-sheet").hidden && document.activeElement === document.getElementById("tr-open")`, "Esc closed it, the focus back on the card's button");
    },
  },
  {
    name: "cleanup (Stage 6.0k): what is left removed (the project and its sessions)",
    async run(ctx) {
      if (!made) return;
      const base = ctx.fragSrv.base;
      // (Stage 7.7a: their answers seen — the session is gone already when the steps before passed: they deleted it)
      const del = (await fetch(`${base}/api/sessions/${made.sid}/delete`, { method: "POST", headers: H(base), body: "{}" })).status;
      const rm = (await fetch(`${base}/api/projects/${made.pid}/remove`, { method: "POST", headers: H(base), body: JSON.stringify({ sessions: "delete" }) })).status;
      made = undefined;
      expect([[200, 404].includes(del), rm]).toEqual([true, 200]);
    },
  },
] satisfies E2EStep[];
