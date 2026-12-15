// Stage 9.9g (D479-D480; design 9.8 §6.3c-d, mockup d4): line comments on the Changes tab's diff. The module makes its
// own git repository (a.txt changed) and a session in it, opens a.txt's diff, comments on two lines (a click on the
// new line's number cell; the keyboard: ↓ to the removed line, then c), reloads — the comments are still there under
// their lines and the row says "2 comments" — then "Send 2 comments" (the band's primary): the chat has one message
// with both, path:line and the lines fenced; the comments fold as sent. Its last step removes the project (rule 11).
// Old code: no number cell takes a comment.
import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, leave, setValue, type E2EStep } from "../helpers/e2e.ts";

let made: { pid: string; sid: string } | undefined;
const H = (base: string) => ({ origin: base, "content-type": "application/json" });
const ROW = `[...document.querySelectorAll("#ch-body .ch-row")].find((b) => b.textContent.includes("a.txt"))`;
const CELL = (side: string, n: number) => `document.querySelector('#ch-body .ln[data-side="${side}"][data-ln-${side}="${n}"] > .no.cc-cell')`;
const NOTES = `[...document.querySelectorAll("#ch-body .cc-host .cc-note .cc-words")].map((n) => n.textContent)`;

export default [
  {
    name: "change-comments (Stage 9.9g): two line comments on a diff (a click; ↓ then c) stay after a reload; Send sends one message and folds them",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const repo = join(ctx.tmp, "lc-repo"), gitHome = join(ctx.tmp, "lc-home");
      for (const d of [repo, gitHome]) mkdirSync(d, { recursive: true });
      writeFileSync(join(repo, "a.txt"), "one\ntwo\nthree\n");
      const git = (...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      };
      for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) git(...a);
      writeFileSync(join(repo, "a.txt"), "one\n2\nthree\n");
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H(base), body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      // (Stage 12.4m, D638: a repository with a commit asks by default) this folder, picked
      expect((await fetch(`${base}/api/projects/${pid}/worktree`, { method: "POST", headers: H(base), body: JSON.stringify({ env: "here" }) })).status).toBe(200);
      await page.eval(`(window.__lcId = undefined, __piayn.loadProjects().then(() => __piayn.newSession(${JSON.stringify(pid)})).then((id) => { window.__lcId = id || "none"; }), true)`);
      await page.until(`!!window.__lcId && __piayn.current === window.__lcId`, "a session in the repository open");
      const sid = await page.eval<string>(`__piayn.current`);
      made = { pid, sid };
      const toDiff = async () => {
        await page.until(`!document.getElementById("changes-btn").hidden`, "the Changes button");
        await page.eval(`document.getElementById("changes-btn").click()`);
        await page.until(`!!(${ROW})`, "the tab's a.txt row");
        await page.eval(`${ROW}.click()`);
        await page.until(`!!${CELL("new", 2)} && !!${CELL("old", 2)}`, "a.txt's diff, its number cells taking a comment");
      };
      await toDiff();
      // a click on the new line's number cell: a box under the line
      await page.eval(`${CELL("new", 2)}.click()`);
      await page.until(`!!document.querySelector("#ch-body .cc-box textarea")`, "the box");
      await page.eval(setValue("#ch-body .cc-box textarea", "say <b>two</b> in words"));
      await page.eval(`document.querySelector("#ch-body .cc-box .cc-go").click()`);
      await page.until(`JSON.stringify(${NOTES}) === ${JSON.stringify(JSON.stringify(["say <b>two</b> in words"]))}`, "the first comment under its line");
      // the keyboard: the first line's cell, ↓ to the removed line, c
      await page.eval(`${CELL("new", 1)}.focus()`);
      await page.key("ArrowDown", "ArrowDown", 40);
      expect(await page.eval(`document.activeElement === ${CELL("old", 2)}`)).toBe(true);
      await page.key("c", "KeyC", 67);
      await page.until(`!!document.querySelector("#ch-body .cc-box textarea")`, "the box from the keyboard");
      await page.eval(setValue("#ch-body .cc-box textarea", "why was two removed?"));
      await page.eval(`document.querySelector("#ch-body .cc-box .cc-go").click()`);
      await page.until(`${NOTES}.length === 2`, "two comments");
      expect(await page.eval(`!!document.querySelector("#ch-body .cc-host b")`)).toBe(false); // (text, never HTML)
      // a reload: still there; the row counts them
      await leave(page);
      await page.until(`document.readyState === "complete" && __piayn.current === ${JSON.stringify(sid)}`, "the session again after the reload", 15_000);
      await toDiff();
      await page.until(`${NOTES}.length === 2`, "the two comments after the reload");
      await page.eval(`document.getElementById("ch-back").click()`);
      await page.until(`!!(${ROW}) && ${ROW}.parentElement.querySelector(".cc-count") && /2/.test(${ROW}.parentElement.querySelector(".cc-count").textContent)`, "the row's count");
      // Send: one message in the chat; the comments fold as sent
      expect(await page.eval(`document.getElementById("cc-send").className`)).toBe("btn btn-primary");
      await page.eval(`document.getElementById("cc-send").click()`);
      await page.until(`!document.getElementById("cc-send")`, "sent: the button goes");
      await page.until(`[...document.querySelectorAll("#hist .msg-user, #col .msg-user")].some((n) => n.textContent.includes("a.txt:2") && n.textContent.includes("why was two removed?") && n.textContent.includes("say <b>two</b> in words"))`, "the message in the chat", 15_000);
      await page.eval(`${ROW}.click()`);
      await page.until(`!!document.querySelector("#ch-body .cc-sent summary") && ${NOTES}.length === 0`, "the sent comments folded");
    },
  },
  {
    name: "change-comments: the project goes (rule 11)",
    async run(ctx) {
      const { page } = ctx;
      if (!made) return;
      const { pid } = made;
      const base = ctx.fragSrv.base;
      await page.until(`!__piayn.busy && !__piayn.sending`, "the page idle", 15_000);
      await page.eval(`(window.__lcId = undefined, __piayn.newSession(__piayn.projects.find((p) => p.id !== ${JSON.stringify(pid)} && p.available !== false).id).then((id) => { window.__lcId = id || "none"; }), true)`);
      await page.until(`!!window.__lcId && __piayn.current === window.__lcId && __piayn.sessionProjects[__piayn.current] !== ${JSON.stringify(pid)}`, "a session of another project open");
      await page.until(`__piayn.changeLooks.size === 0`, "the page's Changes counts answered");
      const r = await fetch(`${base}/api/projects/${pid}/remove`, { method: "POST", headers: H(base), body: JSON.stringify({ sessions: "delete" }) });
      expect(r.status).toBe(200);
      made = undefined;
      await page.eval(`__piayn.loadProjects().then(__piayn.renderSessions)`);
    },
  },
] satisfies E2EStep[];
