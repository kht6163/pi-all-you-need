// Stage 9.9f: PR create (web/features/pr-create) in Chrome, on the fragment server with the fake gh and push's loopback
// git-http-backend as GitHub (tests/e2e.d/push.ts's serverEnv, taken as it is: one env per fragment server; the remote
// started inside the step on that port). The module makes its own repository (a clone of the remote's main, origin named
// github.com/acme/api, branch feat/login with one commit, one file not committed: the Changes button shows) as a project
// with one session, turns "push" and "pr-create" on, opens the Changes tab: its band has "Create PR" (a text button, not
// filled); pressed, the branch not pushed yet opens the push sheet (the target typed, Push), whose push goes on to the
// PR sheet; the fake gh answers an open PR of that branch (its default `pr list`: #7), so the sheet shows "already open"
// with its link (a create itself: tests/web-pr-create.test.tsx and tests/pr-create-http.test.ts). Esc closes it; no page
// error. It turns the switches off again and deletes its session and project. (Without git-http-backend nothing.)
import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, postFromPage, setValue, shown, tr, type E2EStep } from "../helpers/e2e.ts";
import { gitHttpRemote, gitIn, HTTP_BACKEND, type GitHttpRemote } from "../helpers/git-remote.ts";
import { serverEnv } from "./push.ts";
export { serverEnv };

const PORT = Number(new URL(serverEnv.PIAYN_PUSH_REMOTE).port);
const psh = (a: string) => `document.querySelector('#psh-body [data-psh-act="${a}"]')`;
let made: { sid: string; pid: string } | undefined;

export default [
  {
    name: "pr-create (Stage 9.9f): the Changes band's Create PR -> the push sheet first -> the PR sheet -> an open PR's link; Esc",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      if (!HTTP_BACKEND) return;
      let remote: GitHttpRemote;
      try { remote = gitHttpRemote(join(ctx.tmp, "pcr-remote"), undefined, PORT); } catch (e) { throw new Error(`the loopback remote's port ${PORT} (push.ts's, chosen at load) is taken; run again: ${e}`); }
      try {
        const base = ctx.fragSrv.base;
        const H = { origin: base, "content-type": "application/json" };
        remote.repo("acme/api");
        const repo = join(ctx.tmp, "pcr-repo");
        mkdirSync(repo, { recursive: true });
        gitIn(repo, ["init", "-q", "-b", "main"]);
        writeFileSync(join(repo, "README"), "api\n");
        gitIn(repo, ["add", "README"]);
        gitIn(repo, ["commit", "-qm", "base"]);
        gitIn(repo, ["push", "-q", remote.path("acme/api"), "main"]);
        gitIn(repo, ["remote", "add", "origin", "https://github.com/acme/api.git"]);
        gitIn(repo, ["checkout", "-qb", "feat/login"]);
        writeFileSync(join(repo, "login.txt"), "a login form\n");
        gitIn(repo, ["add", "login.txt"]);
        gitIn(repo, ["commit", "-qm", "Add login form"]);
        const sha = gitIn(repo, ["rev-parse", "HEAD"]).trim();
        writeFileSync(join(repo, "notes.txt"), "not committed\n");
        const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H, body: JSON.stringify({ path: repo }) })).json() as any;
        const pid = String(p.project?.id ?? p.id);
        const s = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: H, body: JSON.stringify({ projectId: pid }) })).json() as any;
        const sid = String(s.id);
        made = { sid, pid };
        expect(await postFromPage(page, "/api/extensions", { id: "push", on: true })).toBe(200);
        expect(await postFromPage(page, "/api/extensions", { id: "pr-create", on: true })).toBe(200);
        await page.eval(`location.hash = ${JSON.stringify(`#${sid}`)}`);
        await page.until(`location.hash === ${JSON.stringify(`#${sid}`)} && ${shown} === ${JSON.stringify(sid)} && !document.getElementById("text").disabled`, "the repository's session open");
        await page.until(`!document.getElementById("changes-btn").hidden`, "the Changes button");
        await page.eval(`document.getElementById("changes-btn").click()`);
        // the band: Create PR, a text button (the band's filled one is another feature's)
        await page.until(`!!document.querySelector("#ch-panel .ch-foot #pcr-open")`, "the band's Create PR", 20_000);
        expect(await page.eval(`[document.getElementById("pcr-open").className, document.getElementById("pcr-open").textContent]`)).toEqual(["btn", await tr(page, "prCreate.button")]);
        await page.eval(`document.getElementById("pcr-open").click()`);
        // not pushed yet: the push sheet (a first target: its name typed), then Push
        await page.until(`!document.getElementById("psh-dialog").hidden && document.getElementById("psh-body").dataset.phase === "target"`, "the push sheet first", 20_000);
        await page.eval(setValue('#psh-body [data-ui-key="psh-retype"]', "acme/api", { focus: true }));
        await page.eval(`${psh("continue")}.click()`);
        await page.until(`document.getElementById("psh-body").dataset.phase === "ready" && !${psh("push")}.disabled`, "the push preview", 30_000);
        await page.eval(`${psh("push")}.click()`);
        // pushed: the push sheet goes, the PR sheet comes and checks; the fake gh's open PR of the branch
        await page.until(`document.getElementById("psh-dialog").hidden && !!document.getElementById("pcr-dialog") && !document.getElementById("pcr-dialog").hidden && document.getElementById("pcr-body").dataset.phase === "existing"`, "the PR sheet: an open PR", 30_000);
        expect(gitIn(remote.path("acme/api"), ["rev-parse", "refs/heads/feat/login"]).trim()).toBe(sha);
        expect(await page.eval(`(() => { const a = document.querySelector("#pcr-body .pcr-link"); return [document.querySelector("#pcr-body .pcr-done").textContent, a.href, a.target, a.rel, document.getElementById("app").inert, ${layers(2)}]; })()`)) // (the Changes tab's layer, the sheet's)
          .toEqual([await tr(page, "prCreate.existing", { n: 7 }), "https://github.com/acme/api/pull/7", "_blank", "noopener noreferrer", true, true]);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("pcr-dialog").hidden && ${layers(1)} && !document.getElementById("app").inert`, "closed by Esc");
        // the tab closed too (the next module starts without it)
        await page.eval(`document.getElementById("aside-tab-changes").focus()`);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("changes").hidden && ${layers(0)}`, "the Changes tab closed");
        expect(page.errors).toEqual([]);
      } finally { remote.stop(); }
    },
  },
  {
    name: "pr-create (Stage 9.9f): cleanup (switches off, the session and the project removed)",
    async run(ctx) {
      const { page } = ctx;
      expect(await postFromPage(page, "/api/extensions", { id: "pr-create", on: false })).toBe(200);
      expect(await postFromPage(page, "/api/extensions", { id: "push", on: false })).toBe(200);
      if (!made) return;
      const H = { origin: ctx.fragSrv.base, "content-type": "application/json" };
      expect((await fetch(`${ctx.fragSrv.base}/api/sessions/${made.sid}/delete`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      expect((await fetch(`${ctx.fragSrv.base}/api/projects/${made.pid}/remove`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      made = undefined;
    },
  },
] satisfies E2EStep[];
