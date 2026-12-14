// Stage 3.5b: PR comment (public/app.d/pr-comment.js) in Chrome, on the fragment server with the fake gh
// (tests/fixtures/fake-gh: never GitHub; branch feat-x has PR #7, open, pushable; a comment's answer is
// https://github.com/<o>/<n>/pull/7#issuecomment-901). The module makes its own git repository (origin
// github.com/acme/api, branch feat-x) as a project from the test process, with one session in it, and turns the
// "pr-comment" switch on: the stub model's pr_comment call shows its card open under the call (the repository on its
// own, public, "first post to this repository", the bots line, the links line, the body exactly, its size, no inner
// scroll (the tool card's body neither); nothing focused by itself; the card does not cover the composer); Post… opens the confirm dialog (Cancel focused, the red
// button, the name / value rows, the first-time line); Post: "Posted" and the comment's link (a new tab, no opener); a
// second call: no "first post" badge now, Reject: "Not posted (rejected)"; the outcome notes in the transcript; no page
// error. It turns the switch off again and deletes its session and project.
import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { E2E_SLOW, freshSession, postFromPage, shown, tr, type E2EStep } from "../helpers/e2e.ts";
import { poll } from "../helpers/poll.ts";

/** The fragment server's gh: the fake (as tests/e2e.d/pr-watch.ts gives it: the same values), no gh config folder. */
export const serverEnv = { PIAYN_GH: join(import.meta.dir, "..", "fixtures", "fake-gh"), GH_CONFIG_DIR: "/nonexistent/piayn-e2e-gh" };

let made: { sid: string; pid: string } | undefined;
const BODY = "Thanks for the review.\nThe parser now keeps the trailing comma: see https://example.com/notes.";

export default [
  {
    name: "pr-comment (Stage 3.5b): the card under the call; Post… -> the confirm dialog -> posted with its link; a second one rejected",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const H = { origin: base, "content-type": "application/json" };
      const repo = join(ctx.tmp, "prc-repo"), gitHome = join(ctx.tmp, "prc-home");
      for (const d of [repo, gitHome]) mkdirSync(d, { recursive: true });
      writeFileSync(join(repo, "a.txt"), "x\n");
      const git = (...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      };
      for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"], ["switch", "-q", "-c", "feat-x"], ["remote", "add", "origin", "https://github.com/acme/api.git"]]) git(...a);
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H, body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      const s = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: H, body: JSON.stringify({ projectId: pid }) })).json() as any;
      const sid = String(s.id);
      made = { sid, pid };
      expect(await postFromPage(page, "/api/extensions", { id: "pr-comment", on: true })).toBe(200);
      await page.eval(`location.hash = ${JSON.stringify(`#${sid}`)}`);
      await page.until(`location.hash === ${JSON.stringify(`#${sid}`)} && ${shown} === ${JSON.stringify(sid)} && !document.getElementById("text").disabled`, "the repository's session open");
      const say = (args: unknown) => postFromPage(page, `/api/sessions/${sid}/messages`, { text: `STUB_TOOL:pr_comment ${JSON.stringify(args)}` });
      const card = (n: number) => `[...document.querySelectorAll("#log details.tool[data-prc-call]")][${n}]`;
      const state = (n: number) => `(${card(n)} && ${card(n)}.querySelector(".prc-call") && ${card(n)}.querySelector(".prc-call").dataset.state)`;
      expect(await say({ body: BODY })).toBe(202);
      await page.until(`${state(0)} === "pending" && ${card(0)}.open && !!${card(0)}.querySelector(".prc-post")`, "the proposal waits under the call (the card open)");
      const shownCard = await page.eval<any>(`(() => { const b = ${card(0)}.querySelector(".prc-call"); return {
        repo: b.querySelector(".prc-repo").textContent, num: b.querySelector(".prc-num").textContent, vis: b.querySelector(".prc-vis").textContent, first: !!b.querySelector(".prc-first"),
        warns: [...b.querySelectorAll(".prc-warn")].map((x) => x.textContent), body: b.querySelector(".prc-body").textContent, size: b.querySelector(".prc-size").textContent,
        title: b.querySelector(".prc-title").textContent, badge: ${card(0)}.querySelector("summary .prc-call-badge").textContent, focused: document.activeElement && document.activeElement.closest(".prc-call") !== null,
        bodyScroll: b.querySelector(".prc-body").scrollHeight <= b.querySelector(".prc-body").clientHeight + 1 && b.parentElement.scrollHeight <= b.parentElement.clientHeight + 1 }; })()`);
      expect(shownCard).toEqual({
        repo: "acme/api", num: "#7", vis: await tr(page, "prc.public"), first: true, warns: [await tr(page, "prc.botsWarn"), await tr(page, "prc.links", { count: 1, hosts: "example.com" })],
        body: BODY, size: await tr(page, "prc.size", { lines: 2, chars: [...BODY].length }), title: "Fix the parser", badge: await tr(page, "prc.badge.pending"), focused: false, bodyScroll: true,
      });
      // the card is in the log: the composer stays reachable
      expect(await page.eval(`(() => { const t = document.getElementById("text"), r = t.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && (hit === t || t.contains(hit) || hit.closest("#composer, form") !== null); })()`)).toBe(true);
      // Post…: the confirm dialog, Cancel focused, a red button, the rows; Cancel keeps it waiting
      await page.eval(`${card(0)}.querySelector(".prc-post").click()`);
      await page.until(`!document.getElementById("confirm").hidden && document.activeElement === document.getElementById("cf-cancel")`, "the confirm dialog");
      const dialog = await page.eval<any>(`({ ok: document.getElementById("cf-ok").className, title: document.getElementById("cf-title").textContent, keys: [...document.querySelectorAll("#cf-body .prc-cf-k")].map((x) => x.textContent), repo: document.querySelector("#cf-body .prc-cf-repo").textContent, warns: [...document.querySelectorAll("#cf-body .cf-warn")].length })`);
      expect(dialog).toEqual({ ok: "btn btn-outline danger", title: await tr(page, "prc.confirmTitle"), keys: [await tr(page, "prc.cfRepo"), await tr(page, "prc.cfPr"), await tr(page, "prc.cfSize"), await tr(page, "prc.cfWarn")], repo: `acme/api (${await tr(page, "prc.public")})`, warns: 2 });
      await page.eval(`document.getElementById("cf-cancel").click()`);
      await page.until(`document.getElementById("confirm").hidden && ${state(0)} === "pending"`, "cancelled: still waiting");
      await page.eval(`${card(0)}.querySelector(".prc-post").click()`);
      await page.until(`!document.getElementById("confirm").hidden`, "the confirm dialog again");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`${state(0)} === "posted" && !!${card(0)}.querySelector(".prc-call .prc-link")`, "posted, with its link");
      expect(await page.eval(`(() => { const a = ${card(0)}.querySelector(".prc-call .prc-link"); return [a.href, a.target, a.rel, ${card(0)}.querySelectorAll(".prc-call button").length]; })()`))
        .toEqual(["https://github.com/acme/api/pull/7#issuecomment-901", "_blank", "noopener noreferrer", 0]);
      expect(await page.eval(`${card(0)}.querySelector("summary .prc-call-badge").textContent`)).toBe(await tr(page, "prc.badge.posted"));
      // a second one: no "first post" badge now; Reject
      expect(await say({ body: "One more thing: the docs need a line too." })).toBe(202);
      // (Stage 9.3m) and the first's Post answered: card 0's outcome can come through the state's rev before it, and while a
      // decision is under way no card takes a click (forced: that answer held 4 s in the page, Reject was dropped)
      await page.until(`${state(1)} === "pending" && !!${card(1)}.querySelector(".prc-reject") && !__piayn.prcBusy`, "the second waits, the first's Post answered");
      expect(await page.eval(`!!${card(1)}.querySelector(".prc-first")`)).toBe(false);
      await page.eval(`${card(1)}.querySelector(".prc-reject").click()`);
      await page.until(`${state(1)} === "rejected"`, "rejected");
      expect(await page.eval(`${card(1)}.querySelector(".prc-outcome").textContent`)).toBe(await tr(page, "prc.rejected"));
      await page.until(`[...document.querySelectorAll("#log [data-itype=note]")].length >= 2`, "the outcome notes");
    },
  },
  {
    name: "pr-comment (Stage 3.5b): cleanup (switch off, the session and the project removed)",
    async run(ctx) {
      const { page } = ctx;
      expect(await postFromPage(page, "/api/extensions", { id: "pr-comment", on: false })).toBe(200);
      if (!made) return;
      // (Stage 6.6l) the session idle and the Changes count the page asked for after its last run (a tool call ended:
      // app.d/changes.js refreshChangeCount) answered first: removing the project kills that look's git, answered 500
      // ("git status failed: "), a console error that failed the next module's first step (push; wave 6.5 and here)
      await page.until(`!(__piayn.lastState && __piayn.lastState.busy) && __piayn.changeLooks.size === 0`, "the session idle, the page's Changes count done");
      // (Stage 12.3i) and the page's look at its last run end held by the server: the open session sees the run end its
      // `sessions` event brings (100 ms after the run's state; web/features/sidebar/marks.ts seeOpen) and POSTs /seen; a
      // delete landing while that POST is on its way answers it 404, a console error (3 merge runs, 12.1r–12.3d). The
      // server's row (not the page's: its endedAt can still be the run before) has seenAt = endedAt once that POST landed
      const sid = made.sid;
      await poll("the server holding the page's look at the last run end", async () => ((await (await fetch(`${ctx.fragSrv.base}/api/sessions`)).json()) as any).sessions?.find((r: any) => r.id === sid),
        { ok: (r: any) => !!r && !r.busy && typeof r.endedAt === "number" && r.seenAt === r.endedAt, ms: 10_000 * E2E_SLOW, every: 50 });
      const H = { origin: ctx.fragSrv.base, "content-type": "application/json" };
      expect((await fetch(`${ctx.fragSrv.base}/api/sessions/${made.sid}/delete`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      expect((await fetch(`${ctx.fragSrv.base}/api/projects/${made.pid}/remove`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      made = undefined;
    },
  },
] satisfies E2EStep[];
