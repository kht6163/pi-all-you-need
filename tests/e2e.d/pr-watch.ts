// Stage 3.3j: PR watch (public/app.d/pr-watch.js) in Chrome, on the fragment server with the fake gh
// (tests/fixtures/fake-gh: never GitHub; it answers that branch feat-x has PR #7, open, checks passing, pushable). The
// module makes its own git repository (origin github.com/o/n, branch feat-x) as a second project from the test process,
// with one session in it, and turns the "pr-watch" switch on: "/watch" shows the header pill (PR #7); the pill opens
// the dialog (the PR's link, its status), Stop asks first and the pill goes; the dialog's field starts it again; Esc
// closes it. Stage 3.4k (several PRs): the field starts PR #8 beside #7 (pill "PR #7 +1", two rows); at 390 px the
// dialog fits the screen and #7's own Stop (asked in its row, confirmed) leaves #8 (pill "PR #8"); "/watch list" opens
// the dialog; "/watch stop 9" says #9 is not watched; "/watch stop" ends the one left; the notes are in the transcript. It turns the
// switch off again and deletes its session and project (later modules start in the fragment server's own project).
import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, postFromPage, setValue, shown, submit, viewport, type E2EStep } from "../helpers/e2e.ts";

/** The fragment server's gh: the fake (absolute path), a config folder that does not exist (a real gh would be signed out), short waits. */
export const serverEnv = { PIAYN_GH: join(import.meta.dir, "..", "fixtures", "fake-gh"), PIAYN_PRWATCH_MS: "200", GH_CONFIG_DIR: "/nonexistent/piayn-e2e-gh" };

// (Stage 9.9a, D464) the pill is drawn but hidden in the top bar (the overview's PR watch row says it): shown = not hidden
const visible = (id: string) => id === "prw-chip" ? `!document.getElementById("prw-chip").hidden` : `(() => { const n = document.getElementById(${JSON.stringify(id)}); return !!n && !n.hidden && n.getClientRects().length > 0; })()`;
let made: { sid: string; pid: string } | undefined;

export default [
  {
    name: "pr-watch (Stage 3.3j, 3.4k): /watch shows the pill; the dialog's link, Stop (confirmed), Watch again, a second PR (two rows), Esc; 390 px: one row's Stop; /watch list; /watch stop",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const H = { origin: base, "content-type": "application/json" };
      // a git repository of its own (origin on github.com, branch feat-x), as a project with one session
      const repo = join(ctx.tmp, "prw-repo");
      // (host git with a HOME of its own and no global config: the developer's ~/.gitconfig is not read)
      const gitHome = join(ctx.tmp, "prw-home");
      for (const d of [repo, gitHome]) mkdirSync(d, { recursive: true });
      writeFileSync(join(repo, "a.txt"), "x\n");
      const git = (...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      };
      for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"], ["switch", "-q", "-c", "feat-x"], ["remote", "add", "origin", "https://github.com/o/n.git"]]) git(...a);
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H, body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      const s = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: H, body: JSON.stringify({ projectId: pid }) })).json() as any;
      const sid = String(s.id);
      made = { sid, pid };
      expect(await postFromPage(page, "/api/extensions", { id: "pr-watch", on: true })).toBe(200);
      await page.eval(`location.hash = ${JSON.stringify(`#${sid}`)}`);
      await page.until(`location.hash === ${JSON.stringify(`#${sid}`)} && ${shown} === ${JSON.stringify(sid)} && !document.getElementById("text").disabled`, "the repository's session open");
      // /watch: the branch's PR, the pill
      await submit(page, "/watch");
      await page.until(`${visible("prw-chip")} && document.getElementById("prw-chip").textContent.includes("PR #7")`, "the pill");
      await page.until(`document.getElementById("prw-chip").dataset.checks === "passed"`, "the first look");
      // the pill (hidden in the top bar; its click is code's) opens the dialog: the PR's link (a new tab, no opener), its status
      await page.eval(`document.getElementById("prw-chip").click()`);
      await page.until(`${visible("prw-dialog")} && !!document.querySelector("#prw-body .prw-link") && ${layers(1)}`, "the dialog");
      expect(await page.eval(`(() => { const a = document.querySelector("#prw-body .prw-link"); return [a.href, a.target, a.rel, document.querySelector("#prw-body .prw-status").dataset.status]; })()`))
        .toEqual(["https://github.com/o/n/pull/7", "_blank", "noopener noreferrer", "watching"]);
      expect(await page.eval(`document.getElementById("app").inert`)).toBe(true);
      // Stop asks first (in the dialog: Cancel keeps it); then the pill goes and the dialog offers to watch
      await page.eval(`document.querySelector('#prw-body [data-prw-act="stop"]').click()`);
      await page.until(`!!document.getElementById("prw-ask") && document.activeElement === document.querySelector('#prw-body [data-prw-act="keep"]')`, "the stop question");
      await page.eval(`document.querySelector('#prw-body [data-prw-act="keep"]').click()`);
      await page.until(`!document.getElementById("prw-ask") && !!document.querySelector('#prw-body [data-prw-act="stop"]') && ${visible("prw-chip")}`, "kept");
      await page.eval(`document.querySelector('#prw-body [data-prw-act="stop"]').click()`);
      await page.until(`!!document.getElementById("prw-ask")`, "asked again");
      await page.eval(`document.querySelector('#prw-body [data-prw-act="stop-yes"]').click()`);
      await page.until(`document.getElementById("prw-chip").hidden && !!document.getElementById("prw-pr") && !document.getElementById("prw-msg").hidden`, "stopped; the field");
      // the field: "7" and Watch
      await page.eval(`(() => { ${setValue("#prw-pr", "7")}; document.querySelector('#prw-body [data-prw-act="start"]').click(); })()`);
      // (Stage 9.3c) and Watch enabled again: the row and the pill can come over the stream before the POST's answer, and
      // Watch stays disabled until then (a click on it does nothing)
      await page.until(`${visible("prw-chip")} && !!document.querySelector("#prw-body .prw-link") && !document.querySelector('#prw-body [data-prw-act="start"]').disabled`, "watching again");
      // Stage 3.4k: another PR from the same field: two rows, the pill "PR #7 +1", the field empty again
      await page.eval(`(() => { ${setValue("#prw-pr", "8")}; document.querySelector('#prw-body [data-prw-act="start"]').click(); })()`);
      await page.until(`document.querySelectorAll("#prw-body .prw-row").length === 2 && document.getElementById("prw-chip").textContent.includes("PR #7 +1") && document.getElementById("prw-pr").value === ""`, "two watches");
      const ids = await page.eval<string[]>(`[...document.querySelectorAll("#prw-body .prw-row")].map((r) => r.dataset.prwId + ":" + r.querySelector(".prw-link").textContent)`);
      expect(ids.map((x) => x.split(":")[1]!.includes("PR #"))).toEqual([true, true]); // (Stage 10.2c: "acme/api의 PR #7")
      const id7 = ids[0]!.split(":")[0]!, id8 = ids[1]!.split(":")[0]!;
      expect([ids[0]!.includes("#7"), ids[1]!.includes("#8"), id7 !== id8]).toEqual([true, true, true]);
      // Esc closes it; the focus goes back to the pill
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("prw-dialog").hidden && ${layers(0)} && !document.getElementById("app").inert`, "closed by Esc");
      // 390 px: the dialog (two rows) fits; #7's own Stop asks in its row, Cancel keeps it, Stop ends it and leaves #8
      const row = (id: string, act: string) => `document.querySelector('#prw-body .prw-row[data-prw-id="${id}"] [data-prw-act="${act}"][data-prw-id="${id}"]')`;
      await viewport(page, { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
      try {
        await page.eval(`document.getElementById("prw-chip").click()`);
        await page.until(`${visible("prw-dialog")} && document.querySelectorAll("#prw-body .prw-row").length === 2`, "the dialog at 390 px");
        const r = await page.eval<number[]>(`(() => { const b = document.querySelector("#prw-dialog .prw-panel").getBoundingClientRect(); const s = ${row(id8, "stop")}.getBoundingClientRect(); return [b.left, b.right, document.documentElement.scrollWidth, s.left, s.right]; })()`);
        expect([r[0]! >= 0, r[1]! <= 390, r[2]! <= 390, r[3]! >= 0, r[4]! <= 390]).toEqual([true, true, true, true, true]);
        await page.eval(`${row(id7, "stop")}.click()`);
        await page.until(`!!document.querySelector('#prw-body .prw-row[data-prw-id="${id7}"] #prw-ask') && document.activeElement === ${row(id7, "keep")} && !!${row(id8, "stop")}`, "#7 asked, in its row");
        await page.eval(`${row(id7, "keep")}.click()`);
        await page.until(`!document.getElementById("prw-ask") && !!${row(id7, "stop")}`, "#7 kept");
        await page.eval(`${row(id7, "stop")}.click()`);
        await page.until(`!!${row(id7, "stop-yes")}`, "#7 asked again");
        await page.eval(`${row(id7, "stop-yes")}.click()`);
        await page.until(`document.querySelectorAll("#prw-body .prw-row").length === 1 && !!${row(id8, "stop")} && document.getElementById("prw-chip").textContent.trim() === "PR #8" && !document.getElementById("prw-msg").hidden`, "#7 stopped, #8 left");
        await page.eval(`document.getElementById("prw-close").click()`);
        await page.until(`document.getElementById("prw-dialog").hidden && ${layers(0)}`, "closed");
      } finally { await viewport(page, null); }
      // /watch list: the dialog; /watch stop: the one left, the pill goes; the transcript has the notes
      await submit(page, "/watch list");
      await page.until(`${visible("prw-dialog")} && document.querySelectorAll("#prw-body .prw-row").length === 1`, "opened by /watch list");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("prw-dialog").hidden && ${layers(0)}`, "closed by Esc again");
      // (review) /watch stop with a number not watched while one is: that number is not watched (no request)
      await submit(page, "/watch stop 9");
      await page.until(`!document.getElementById("notice").hidden && document.getElementById("notice").textContent === PiaynI18n.t("prw.notWatched", { number: 9 }) && !document.getElementById("prw-chip").hidden`, "#9 is not watched");
      await submit(page, "/watch stop");
      await page.until(`document.getElementById("prw-chip").hidden`, "stopped by /watch stop");
      await page.until(`document.querySelectorAll("#log [data-itype=note]").length >= 6`, "the notes");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "pr-watch (Stage 3.3j): cleanup (switch off, the session and the project removed)",
    async run(ctx) {
      const { page } = ctx;
      expect(await postFromPage(page, "/api/extensions", { id: "pr-watch", on: false })).toBe(200);
      if (!made) return;
      const H = { origin: ctx.fragSrv.base, "content-type": "application/json" };
      expect((await fetch(`${ctx.fragSrv.base}/api/sessions/${made.sid}/delete`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      expect((await fetch(`${ctx.fragSrv.base}/api/projects/${made.pid}/remove`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      made = undefined;
    },
  },
] satisfies E2EStep[];
