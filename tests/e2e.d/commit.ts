// Stage 9.9e (D474-D476, D481; design 9.8 §6.1, mockup d4): commit from the Changes tab. The module makes its own git
// repository (a.txt changed, b.txt and c.txt new; an author in its config) and a session in it: the tab's rows carry
// check boxes, all checked, the band says three files are picked and "Commit…" is its one filled button; c.txt is
// unchecked (two), Commit… opens the sheet (#app inert, the preview's files, the hooks line: the repository has a
// pre-commit hook, which never runs), a message, Commit: the sheet closes, the band says "commit <short> made", the list
// keeps c.txt only and git has the commit (a.txt and b.txt, not c.txt; the hook's marker file not made). Undo: the
// three files are listed again and HEAD is back. Its last step removes the project (rule 11). Old code: no boxes.
import { expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, setValue, type E2EStep } from "../helpers/e2e.ts";

let made: { pid: string } | undefined;
const H = (base: string) => ({ origin: base, "content-type": "application/json" });
const ROWS = `[...document.querySelectorAll("#ch-body .ch-row .ch-path")].map((n) => n.textContent)`;
const BOX = (p: string) => `[...document.querySelectorAll("#ch-body .ch-item")].find((li) => li.querySelector(".ch-path").textContent === ${JSON.stringify(p)}).querySelector(".cmt-pick input")`;

export default [
  {
    name: "commit (Stage 9.9e): the Changes tab's boxes pick two of three files, the sheet previews and commits them (no hook runs); the band says so; Undo lists the three again",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const repo = join(ctx.tmp, "cu-repo"), gitHome = join(ctx.tmp, "cu-home"), marker = join(ctx.tmp, "cu-hook-ran");
      for (const d of [repo, gitHome]) mkdirSync(d, { recursive: true });
      const git = (...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
        return r.stdout.toString().trim();
      };
      writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
      for (const a of [["init", "-q"], ["config", "user.name", "Cu Tester"], ["config", "user.email", "cu@example.com"], ["add", "-A"], ["commit", "-qm", "init"]]) git(...a);
      const first = git("rev-parse", "HEAD");
      writeFileSync(join(repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
      chmodSync(join(repo, ".git", "hooks", "pre-commit"), 0o755);
      writeFileSync(join(repo, "a.txt"), "one\n2\n");
      writeFileSync(join(repo, "b.txt"), "new b\n");
      writeFileSync(join(repo, "c.txt"), "new c\n");
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H(base), body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      made = { pid };
      await page.eval(`(window.__cuId = undefined, __piayn.loadProjects().then(() => __piayn.newSession(${JSON.stringify(pid)})).then((id) => { window.__cuId = id || "none"; }), true)`);
      await page.until(`!!window.__cuId && __piayn.current === window.__cuId`, "a session in the repository open");
      await page.until(`!document.getElementById("changes-btn").hidden && document.getElementById("changes-count").textContent === "3"`, "the button with its count");
      await page.eval(`document.getElementById("changes-btn").click()`);
      await page.until(`document.querySelectorAll("#aside #ch-body .cmt-pick input").length === 3 && !!document.getElementById("cmt-open") && /main/.test(document.getElementById("cmt-text").textContent) && /3/.test(document.getElementById("cmt-text").textContent)`, "the rows' boxes and the band");
      expect(await page.eval(`[[...document.querySelectorAll("#ch-body .cmt-pick input")].map((i) => i.checked), document.getElementById("cmt-open").className, document.querySelectorAll("#ch-panel .pf .btn-primary").length]`)).toEqual([[true, true, true], "btn btn-primary", 1]);
      // c.txt out: two picked
      await page.eval(`${BOX("c.txt")}.click()`);
      await page.until(`!${BOX("c.txt")}.checked && /2/.test(document.getElementById("cmt-text").textContent)`, "two picked");
      await page.eval(`document.getElementById("cmt-open").click()`);
      await page.until(`!!document.getElementById("cmt-sheet") && !document.getElementById("cmt-sheet").hidden && !!document.getElementById("cmt-message") && document.getElementById("cmt-body").dataset.phase === "ready"`, "the sheet's preview");
      const sheet = await page.eval<Record<string, unknown>>(`({ inert: document.getElementById("app").inert, files: [...document.querySelectorAll(".cmt-files .cmt-path")].map((n) => n.textContent),
        hooks: !!document.querySelector(".cmt-hooks") && document.querySelector(".cmt-hooks").textContent.includes("pre-commit"), who: document.querySelector(".cmt-who .cmt-v")?.textContent })`);
      expect(sheet).toEqual({ inert: true, files: ["a.txt", "b.txt"], hooks: true, who: "Cu Tester <cu@example.com>" });
      await page.eval(setValue("#cmt-message", "Add b, fix a"));
      await page.until(`!document.getElementById("cmt-go").disabled`, "Commit enabled");
      await page.eval(`document.getElementById("cmt-go").click()`);
      await page.until(`document.getElementById("cmt-sheet").hidden && /[0-9a-f]{7}/.test(document.getElementById("cmt-text").textContent) && JSON.stringify(${ROWS}) === '["c.txt"]'`, "committed: the band's line, the list with c.txt");
      expect(await page.eval(`[document.getElementById("app").inert, !!document.getElementById("cmt-undo")]`)).toEqual([false, true]);
      expect(git("log", "-1", "--format=%s|%an")).toBe("Add b, fix a|Cu Tester");
      expect(git("show", "--name-only", "--format=", "HEAD").split("\n")).toEqual(["a.txt", "b.txt"]);
      expect(existsSync(marker)).toBe(false);
      // Undo: HEAD back, the three files listed again
      await page.eval(`document.getElementById("cmt-undo").click()`);
      await page.until(`!document.getElementById("cmt-undo") && document.querySelectorAll("#ch-body .ch-row").length === 3`, "undone: three files again");
      expect(git("rev-parse", "HEAD")).toBe(first);
      // every /commit request answered (GET on opening, after the commit and after the undo; POST preview, commit, undo):
      // none still out when the project goes (a 404 would be a console error)
      await page.until(`performance.getEntriesByType("resource").filter((e) => /\\/api\\/sessions\\/[^/]+\\/commit$/.test(e.name)).length >= 6`, "the commit requests answered");
      await page.eval(`document.getElementById("ch-body").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("aside").hidden && ${layers(0)}`, "the tab closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "commit: the project goes (rule 11)",
    async run(ctx) {
      const { page } = ctx;
      if (!made) return;
      const { pid } = made;
      const base = ctx.fragSrv.base;
      await page.until(`!__piayn.busy && !__piayn.sending`, "the page idle");
      await page.eval(`(window.__cuId = undefined, __piayn.newSession(__piayn.projects.find((p) => p.id !== ${JSON.stringify(pid)} && p.available !== false).id).then((id) => { window.__cuId = id || "none"; }), true)`);
      await page.until(`!!window.__cuId && __piayn.current === window.__cuId && __piayn.sessionProjects[__piayn.current] !== ${JSON.stringify(pid)}`, "a session of another project open");
      await page.until(`__piayn.changeLooks.size === 0`, "the page's Changes counts answered");
      const r = await fetch(`${base}/api/projects/${pid}/remove`, { method: "POST", headers: H(base), body: JSON.stringify({ sessions: "delete" }) });
      expect(r.status).toBe(200);
      made = undefined;
      await page.eval(`__piayn.loadProjects().then(__piayn.renderSessions)`);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
