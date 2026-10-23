// Stage 3.5e: Push (public/app.d/push.js) in Chrome, on the fragment server with the fake gh (tests/fixtures/fake-gh:
// never GitHub; acme/api is pushable, public, default branch main; its credential helper answers the fake token) and a
// loopback git-http-backend as GitHub (tests/helpers/git-remote.ts, started inside the step on the port this module
// chose at load: the fragment server's PIAYN_PUSH_REMOTE). The module makes its own git repository from the test
// process (a clone of the remote's main, origin named github.com/acme/api, branch release/login with one commit that
// adds a .gitmodules file) as a project with one session, opens the session menu with the "push" switch off (no Push
// entry) and turns the switch on (Stage 3.7w: the entry shows in the open menu, hides when it is turned off and shows
// again): the session menu's "Push to GitHub…" opens the dialog, which checks at once; a first target asks for the repository's name (Continue only once it
// is typed); the preview shows the branch, the commit, the .gitmodules warning with its own check and asks for the
// deployment-like branch's name (Push only once both are done; nothing focused on Push); at 390 px the dialog fits the
// screen; Push lands exactly that commit on the remote, the result's compare link opens a new tab without an opener;
// the transcript has the note; Esc closes; no page error. It turns the switch off again and deletes its session and
// project. (Without git-http-backend the steps check nothing.)
import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, postFromPage, shown, tr, type E2EStep } from "../helpers/e2e.ts";
import { gitHttpRemote, gitIn, HTTP_BACKEND, type GitHttpRemote } from "../helpers/git-remote.ts";

/** The loopback remote's port, chosen at load outside the kernel's ephemeral range (the server starts after the load). */
const PUSH_PORT = 20000 + Math.floor(Math.random() * 12000);
/** The fragment server's gh (the fake: as tests/e2e.d/pr-watch.ts gives it, the same values) and push's remote. */
export const serverEnv = { PIAYN_GH: join(import.meta.dir, "..", "fixtures", "fake-gh"), GH_CONFIG_DIR: "/nonexistent/piayn-e2e-gh", PIAYN_PUSH_REMOTE: `http://127.0.0.1:${PUSH_PORT}/` };

const visible = (id: string) => `(() => { const n = document.getElementById(${JSON.stringify(id)}); return !!n && !n.hidden && n.getClientRects().length > 0; })()`;
const act = (a: string) => `document.querySelector('#psh-body [data-psh-act="${a}"]')`;
/** Types into the dialog's field as a person would (its input event). */
const type = (v: string) => `(() => { const x = document.querySelector('#psh-body [data-ui-key="psh-retype"]'); x.focus(); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event("input")); })()`;
let made: { sid: string; pid: string } | undefined;

export default [
  {
    name: "push (Stage 3.5e): the session menu -> the target typed -> the preview (the warning's check, the branch typed) -> Push -> the compare link; 390 px; Esc",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      if (!HTTP_BACKEND) return;
      let remote: GitHttpRemote;
      try { remote = gitHttpRemote(join(ctx.tmp, "psh-remote"), undefined, PUSH_PORT); } catch (e) { throw new Error(`the loopback remote's port ${PUSH_PORT} (chosen at load) is taken; run again: ${e}`); }
      try {
        const base = ctx.fragSrv.base;
        const H = { origin: base, "content-type": "application/json" };
        // the project: a clone of the remote's main, origin named as GitHub's, branch release/login with one commit
        remote.repo("acme/api");
        const repo = join(ctx.tmp, "psh-repo");
        mkdirSync(repo, { recursive: true });
        gitIn(repo, ["init", "-q", "-b", "main"]);
        writeFileSync(join(repo, "README"), "api\n");
        gitIn(repo, ["add", "README"]);
        gitIn(repo, ["commit", "-qm", "base"]);
        gitIn(repo, ["push", "-q", remote.path("acme/api"), "main"]);
        gitIn(repo, ["remote", "add", "origin", "https://github.com/acme/api.git"]);
        gitIn(repo, ["checkout", "-qb", "release/login"]);
        writeFileSync(join(repo, "login.txt"), "a login form\n");
        writeFileSync(join(repo, ".gitmodules"), "[submodule]\n");
        gitIn(repo, ["add", "login.txt", ".gitmodules"]);
        gitIn(repo, ["commit", "-qm", "Add login form"]);
        const sha = gitIn(repo, ["rev-parse", "HEAD"]).trim();
        const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H, body: JSON.stringify({ path: repo }) })).json() as any;
        const pid = String(p.project?.id ?? p.id);
        const s = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: H, body: JSON.stringify({ projectId: pid }) })).json() as any;
        const sid = String(s.id);
        made = { sid, pid };
        await page.eval(`location.hash = ${JSON.stringify(`#${sid}`)}`);
        await page.until(`location.hash === ${JSON.stringify(`#${sid}`)} && ${shown} === ${JSON.stringify(sid)} && !document.getElementById("text").disabled`, "the repository's session open");
        // Stage 3.7w: the session menu opened while the switch is off has no Push; turned on (the event reaching the page,
        // as GET /api/extensions answering after a page load would), the entry shows in the menu still open, and hides
        // again when it is turned off — no reopening (a list refresh landing now would close a row's menu: settled first)
        await page.until(`!!document.querySelector("#sessions .s-row.active .s-more")`, "the open session's row");
        await page.eval(`refreshSessions()`);
        await page.eval(`document.querySelector("#sessions .s-row.active .s-more").click()`);
        const entry = `document.querySelector('#session-menu [data-act="push"]')`;
        const menuOpen = `!document.getElementById("session-menu").hidden && document.getElementById("session-menu").__btn === document.querySelector("#sessions .s-row.active .s-more")`;
        await page.until(`${menuOpen} && !!${entry} && ${entry}.hidden`, "the menu without Push (switch off)");
        expect(await postFromPage(page, "/api/extensions", { id: "push", on: true })).toBe(200);
        await page.until(`${menuOpen} && !${entry}.hidden && ${entry}.getClientRects().length > 0`, "Push shown in the open menu");
        const box = await page.eval<number[]>(`(() => { const r = document.getElementById("session-menu").getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; })()`);
        expect([box[0]! >= 0, box[1]! <= box[2]!]).toEqual([true, true]); // (placed again: within the window)
        expect(await postFromPage(page, "/api/extensions", { id: "push", on: false })).toBe(200);
        await page.until(`${menuOpen} && ${entry}.hidden`, "Push hidden again in the open menu");
        expect(await postFromPage(page, "/api/extensions", { id: "push", on: true })).toBe(200);
        await page.until(`${menuOpen} && !${entry}.hidden`, "the menu's Push entry");
        await page.eval(`document.querySelector('#session-menu [data-act="push"]').click()`);
        // a first target: the name typed before any host git; Continue only then
        await page.until(`${visible("psh-dialog")} && document.getElementById("psh-body").dataset.phase === "target" && ${layers(1)}`, "the target check", 20_000);
        expect(await page.eval(`[document.querySelector("#psh-body .psh-repo-name").textContent, document.querySelector("#psh-body .psh-vis").dataset.vis, ${act("continue")}.disabled, document.getElementById("app").inert]`))
          .toEqual(["acme/api", "public", true, true]);
        await page.eval(type("acme/ap"));
        expect(await page.eval(`${act("continue")}.disabled`)).toBe(true);
        await page.eval(type("ACME/api"));
        expect(await page.eval(`${act("continue")}.disabled`)).toBe(false);
        await page.eval(`${act("continue")}.click()`);
        await page.until(`document.getElementById("psh-body").dataset.phase === "ready"`, "the preview", 30_000);
        const pv = await page.eval<any>(`(() => { const b = document.getElementById("psh-body"); return {
          commits: [...b.querySelectorAll(".psh-commit")].map((li) => li.querySelector(".psh-sha").textContent + " " + li.querySelector(".psh-subject").textContent),
          kinds: [...b.querySelectorAll(".psh-warn")].map((w) => w.dataset.kind), places: [...b.querySelectorAll(".psh-places li")].map((x) => x.textContent),
          push: ${act("push")}.disabled, pushText: ${act("push")}.textContent, focusOnPush: document.activeElement === ${act("push")}, focus: document.activeElement.id, top: document.querySelector("#psh-dialog .psh-panel").scrollTop, boxes: b.querySelectorAll(".ui-check-input").length,
          native: b.querySelectorAll("select").length }; })()`);
        expect(pv).toEqual({ commits: [`${sha.slice(0, 7)} Add login form`], kinds: ["ci_config"], places: [".gitmodules"], push: true, pushText: await tr(page, "push.pushN", { count: 1 }), focusOnPush: false, focus: "psh-close", top: 0, boxes: 1, native: 0 }); // (the ready preview opens at its top: the target first)
        // the warning's own check, then the deployment-like branch's name: Push only once both are done
        await page.eval(`document.querySelector('#psh-body [data-ui-key="psh-ack:ci_config"]').click()`);
        expect(await page.eval(`${act("push")}.disabled`)).toBe(true);
        await page.eval(type("release/login"));
        expect(await page.eval(`${act("push")}.disabled`)).toBe(false);
        // 390 px: the dialog fits the screen (no sideways scroll), its Push button is within it once scrolled to
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
        try {
          await page.until(`window.innerWidth === 390`, "390 px");
          const r = await page.eval<number[]>(`(() => { const b = document.querySelector("#psh-dialog .psh-panel").getBoundingClientRect(); ${act("push")}.scrollIntoView({ block: "nearest" }); const s = ${act("push")}.getBoundingClientRect(); return [b.left, b.right, document.documentElement.scrollWidth, s.left, s.right, s.bottom]; })()`);
          expect([r[0]! >= 0, r[1]! <= 390, r[2]! <= 390, r[3]! >= 0, r[4]! <= 390, r[5]! <= 800]).toEqual([true, true, true, true, true, true]);
        } finally { await page.send("Emulation.clearDeviceMetricsOverride", {}); }
        // Push: exactly the previewed commit lands; the result's compare link (a new tab, no opener)
        await page.eval(`${act("push")}.click()`);
        await page.until(`document.getElementById("psh-body").dataset.phase === "done"`, "pushed", 30_000);
        expect(await page.eval(`(() => { const a = document.querySelector("#psh-body .psh-compare"); return [a.href, a.target, a.rel]; })()`))
          .toEqual(["https://github.com/acme/api/compare/main...release/login", "_blank", "noopener noreferrer"]);
        expect(gitIn(remote.path("acme/api"), ["rev-parse", "refs/heads/release/login"]).trim()).toBe(sha);
        // Esc closes it; the transcript's note
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("psh-dialog").hidden && ${layers(0)} && !document.getElementById("app").inert`, "closed by Esc");
        await page.until(`[...document.querySelectorAll("#log [data-itype=note]")].some((n) => n.textContent.includes("release/login") && n.textContent.includes(${JSON.stringify(sha.slice(0, 7))}))`, "the push note");
        expect(page.errors).toEqual([]);
      } finally { remote.stop(); }
    },
  },
  {
    name: "push (Stage 3.5e): cleanup (switch off, the session and the project removed)",
    async run(ctx) {
      const { page } = ctx;
      expect(await postFromPage(page, "/api/extensions", { id: "push", on: false })).toBe(200);
      if (!made) return;
      const H = { origin: ctx.fragSrv.base, "content-type": "application/json" };
      expect((await fetch(`${ctx.fragSrv.base}/api/sessions/${made.sid}/delete`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      expect((await fetch(`${ctx.fragSrv.base}/api/projects/${made.pid}/remove`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      made = undefined;
    },
  },
] satisfies E2EStep[];
